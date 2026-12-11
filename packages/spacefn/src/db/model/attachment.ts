/**
 * Attachments: a file in a bucket, held by a Model's JSON column as
 * `{ key, filename, size, contentType }`. The framework picks the key, checks
 * the file against the field's `types` and `maxBytes`, and deletes the object
 * once nothing holds it.
 */
import { Effect, Option, Schema, SchemaTransformation, Stream, type Context } from "effect";
import { Model as EffectModel, type VariantSchema } from "effect/schema";

import { fromBase64Url } from "../../auth/encoding.ts";
import type { DurationInput } from "../../duration.ts";
import { BadRequest, PayloadTooLarge, UnsupportedMediaType } from "../../http/errors.ts";
import { safeName, trustedType } from "../../http/multipart.ts";
import { INFRA } from "../../resource.ts";
import { blobPath, signBlob, signedBlobUrl, verifyBlob } from "../../services/blob-url.ts";
import type { BlobError, BlobShape, PresignedUpload } from "../../services/blob.ts";
import type { BucketResource } from "../../services/bucket.ts";
import type { ImageTransform } from "../../services/images.ts";

/** How a Variant fits its box: cropped to fill it, inside it, or inside it and never enlarged. */
export type { Fit } from "../../services/images.ts";

/** A smaller copy of an image Attachment, made on its first request: its box, and how the image fits it. */
export type VariantSpec = ImageTransform;

export interface AttachmentOptions<V extends Readonly<Record<string, VariantSpec>>> {
	/**
	 * Accepted types, e.g. `["image/png", "image/jpeg"]` or `["image/*"]`. A
	 * file's type is the one its first bytes prove, not the one its sender claims.
	 */
	readonly types: readonly [string, ...string[]];
	/** Largest file, in bytes. */
	readonly maxBytes: number;
	/**
	 * `private` (default): `url()` gives a signed link that expires. `public`:
	 * a stable, unsigned link that browsers and CDNs keep for a year.
	 */
	readonly visibility?: "private" | "public";
	/** Smaller copies of an image, by name: `{ thumb: { width: 96, height: 96 } }`. */
	readonly variants?: V;
}

/** What the column stores. */
export interface StoredAttachment {
	readonly key: string;
	readonly filename: string;
	readonly size: number;
	readonly contentType: string;
}

export interface AttachmentUrlOptions {
	/** How long a private link works. Default 1 hour; a public link never expires. */
	readonly expiresIn?: DurationInput;
}

/** An Attachment as a row holds it. `V` names its Variants. */
export interface Attachment<V extends string = never> extends StoredAttachment {
	/** A link to the file, served through the App's blob route. */
	url(options?: AttachmentUrlOptions): Effect.Effect<string>;
	/** A link to Variant `variant`, made on its first request. */
	url(variant: V, options?: AttachmentUrlOptions): Effect.Effect<string>;
}

const PENDING = "~spacefn/attachment-input";

type Source =
	| { readonly _tag: "File"; readonly file: File }
	| { readonly _tag: "Upload"; readonly token: string }
	| { readonly _tag: "Stored"; readonly stored: StoredAttachment };

/** A file to attach, from `Model.Attachment.store` or `Model.Attachment.fromUpload`: give it to `create` or `update`. */
export interface AttachmentInput {
	readonly [PENDING]: Source;
}

const input = (source: Source): AttachmentInput => ({ [PENDING]: source });

/** Marks an Attachment field, and holds its config. */
export const ATTACHMENT = "~spacefn/attachment";

/** What a field knows of its bucket and checks. */
export interface AttachmentConfig {
	readonly bucket: string;
	readonly resource: Context.Key<any, BlobShape>;
	readonly types: readonly string[];
	readonly maxBytes: number;
	readonly visibility: "private" | "public";
	readonly variants: Readonly<Record<string, VariantSpec>>;
}

type Stored<T> = Schema.Codec<T, string | null>;

export interface AttachmentField<B, V extends string> extends VariantSchema.Field<{
	readonly select: Stored<Attachment<V> | null>;
	readonly insert: Schema.optionalKey<Stored<AttachmentInput | null>>;
	readonly update: Schema.optionalKey<Stored<AttachmentInput | null>>;
	readonly json: Schema.Codec<Attachment<V> | null, unknown>;
}> {
	readonly [ATTACHMENT]: AttachmentConfig;
	readonly "~bucket"?: B;
}

/** The bucket service an Attachment field needs. */
export type AttachmentNeeds<F> = {
	[K in keyof F]: F[K] extends AttachmentField<infer B, any>
		? B extends Context.Key<infer I, any>
			? I
			: never
		: never;
}[keyof F];

/** What writing an Attachment can fail with: a file too large or of a type not accepted, or the store. */
export type AttachmentError = PayloadTooLarge | UnsupportedMediaType | BadRequest | BlobError;

/** `AttachmentError` for a Model with an Attachment field, `never` for any other. */
export type AttachmentErrors<F> = [AttachmentNeeds<F>] extends [never] ? never : AttachmentError;

/** Where Variant `name` of `key` is kept. */
export const variantKey = (name: string, key: string) => `variants/${name}/${key}`;

/** `key` and the keys of its Variants: what goes when the Attachment does. */
export const objectKeys = (config: AttachmentConfig, key: string): string[] => [
	key,
	...Object.keys(config.variants).map((name) => variantKey(name, key)),
];

const DEFAULT_EXPIRES_IN: DurationInput = "1 hour";

class AttachmentValue implements StoredAttachment {
	readonly key: string;
	readonly filename: string;
	readonly size: number;
	readonly contentType: string;
	readonly #config: AttachmentConfig;
	constructor(stored: StoredAttachment, config: AttachmentConfig) {
		this.key = stored.key;
		this.filename = stored.filename;
		this.size = stored.size;
		this.contentType = stored.contentType;
		this.#config = config;
	}
	url(
		variant?: string | AttachmentUrlOptions,
		options?: AttachmentUrlOptions,
	): Effect.Effect<string> {
		const name = typeof variant === "string" ? variant : undefined;
		const opts = typeof variant === "object" ? variant : options;
		if (name !== undefined && !(name in this.#config.variants))
			return Effect.die(new Error(`${name} isn't a Variant of this Attachment`));
		const key = name === undefined ? this.key : variantKey(name, this.key);
		const { bucket } = this.#config;
		if (this.#config.visibility === "public") return Effect.succeed(blobPath(bucket, key));
		return Effect.map(
			signedBlobUrl(bucket, key, opts?.expiresIn ?? DEFAULT_EXPIRES_IN, { method: "GET" }),
			(url) => `${url}&inline=1`,
		);
	}
	toJSON(): StoredAttachment {
		const { key, filename, size, contentType } = this;
		return { key, filename, size, contentType };
	}
}

const StoredStruct = Schema.Struct({
	key: Schema.String,
	filename: Schema.String,
	size: Schema.Number,
	contentType: Schema.String,
});

const isInput = (u: unknown): u is AttachmentInput =>
	typeof u === "object" && u !== null && PENDING in u;

/** The stored value of an input that `create` or `update` has written to the bucket. */
const storedOf = (value: AttachmentInput): StoredAttachment => {
	const source = value[PENDING];
	if (source._tag !== "Stored")
		throw new Error("An Attachment is written by the Model's create or update");
	return source.stored;
};

/**
 * A file column, `t.attachment("avatar")` in its migration: the file lives in
 * `bucket` under a key the framework picks, `<table>/<field>/<id>/<filename>`.
 * Set it with `Model.Attachment.store(file)` or, after a Direct upload,
 * `Model.Attachment.fromUpload(token)`; `null` removes it. Replacing it, or deleting
 * the row for good, deletes the old file once the transaction has committed.
 *
 * ```ts
 * class User extends Model.Class<User>("User")(
 * 	{
 * 		id: Model.Id,
 * 		avatar: Model.Attachment.field(Uploads, {
 * 			types: ["image/png", "image/jpeg"],
 * 			maxBytes: 2 * 1024 * 1024,
 * 			variants: { thumb: { width: 96, height: 96 } },
 * 		}),
 * 	},
 * 	{ table: "users", db: AppDb },
 * ) {}
 * yield* user.update({ avatar: Model.Attachment.store(file) });
 * const src = yield* user.avatar!.url("thumb");
 * ```
 */
export const field = <
	const Name extends string,
	B,
	const V extends Readonly<Record<string, VariantSpec>> = {},
>(
	bucket: BucketResource<Name> & B,
	options: AttachmentOptions<V>,
): AttachmentField<BucketResource<Name> & B, keyof V & string> => {
	if (!Number.isSafeInteger(options.maxBytes) || options.maxBytes <= 0)
		throw new Error(`Attachment maxBytes: ${options.maxBytes} isn't a positive whole number`);
	for (const [name, spec] of Object.entries(options.variants ?? {})) {
		if (!/^[a-z0-9][a-z0-9_-]*$/i.test(name))
			throw new Error(`Variant name ${JSON.stringify(name)}: use letters, digits, - and _`);
		const sizes = [spec.width, spec.height].filter((size) => size !== undefined);
		if (sizes.length === 0 || !sizes.every((size) => Number.isSafeInteger(size) && size > 0))
			throw new Error(`Variant ${name}: give a width or a height, in whole pixels`);
	}
	const config: AttachmentConfig = {
		bucket: bucket[INFRA].name,
		resource: bucket,
		types: options.types,
		maxBytes: options.maxBytes,
		visibility: options.visibility ?? "private",
		variants: options.variants ?? {},
	};
	const value = Schema.declare((u: unknown): u is Attachment<any> => u instanceof AttachmentValue);
	const toValue = SchemaTransformation.transform({
		decode: (stored: StoredAttachment) => new AttachmentValue(stored, config) as Attachment<any>,
		encode: (attachment: Attachment<any>) => (attachment as AttachmentValue).toJSON(),
	});
	const select = Schema.NullOr(
		Schema.fromJsonString(StoredStruct).pipe(Schema.decodeTo(value, toValue)),
	);
	const write = Schema.NullOr(
		Schema.String.pipe(
			Schema.decodeTo(
				Schema.declare(isInput),
				SchemaTransformation.transform({
					decode: (text: string) =>
						input({ _tag: "Stored", stored: JSON.parse(text) as StoredAttachment }),
					encode: (value: AttachmentInput) => JSON.stringify(storedOf(value)),
				}),
			),
		),
	);
	const made = EffectModel.Field({
		select,
		insert: Schema.optionalKey(write),
		update: Schema.optionalKey(write),
		json: Schema.NullOr(StoredStruct.pipe(Schema.decodeTo(value, toValue))),
	});
	return Object.assign(made, { [ATTACHMENT]: config }) as never;
};

/**
 * A file to attach: `create` or `update` checks it against the field's `types`
 * and `maxBytes`, by its first bytes, and writes it to the bucket.
 */
export const store = (file: File): Effect.Effect<AttachmentInput> =>
	Effect.succeed(input({ _tag: "File", file }));

/**
 * A file the browser has sent straight to the bucket, with the URL from the
 * field's `presignUpload`: give back the `token` it came with. `create` or
 * `update` checks the object's size and first bytes before taking it.
 */
export const fromUpload = (token: string): Effect.Effect<AttachmentInput> =>
	Effect.succeed(input({ _tag: "Upload", token }));

/** The config of an Attachment field, or `undefined` for any other field. */
export const attachmentConfig = (field: unknown): AttachmentConfig | undefined =>
	typeof field === "object" && field !== null && ATTACHMENT in field
		? (field as AttachmentField<unknown, never>)[ATTACHMENT]
		: undefined;

/** Whether `value` is an Attachment input still to write. */
export const isPending = (value: unknown): value is AttachmentInput =>
	isInput(value) && value[PENDING]._tag !== "Stored";

const accepts = (types: readonly string[], type: string) =>
	types.some((t) => t === type || (t.endsWith("/*") && type.startsWith(t.slice(0, -1))));

const unsupported = (name: string, type: string, types: readonly string[]) =>
	new UnsupportedMediaType({ message: `"${name}" is ${type}; accepted: ${types.join(", ")}` });

const randomId = () => crypto.randomUUID().replaceAll("-", "");

/**
 * A new object's key under `prefix`, ending in its file's name. `.html` gets
 * a `_` after it, since Laravel Cloud deletes `.html` objects; the
 * Attachment keeps the name as it was.
 */
const newKey = (prefix: string, filename: string) =>
	`${prefix}${randomId()}/${filename}${/\.html?$/i.test(filename) ? "_" : ""}`;

/** How long a claim token from `presignUpload` lasts. */
const CLAIM_EXPIRES_IN: DurationInput = "1 day";

/**
 * A URL for the browser to PUT one file to, under a key of this field, and
 * the token that claims it: `Model.Attachment.fromUpload(token)`.
 */
export const presignUpload = (
	config: AttachmentConfig,
	prefix: string,
	upload: { readonly filename: string; readonly contentType: string; readonly size: number },
): Effect.Effect<
	PresignedUpload & { readonly key: string; readonly token: string },
	PayloadTooLarge | UnsupportedMediaType | BlobError,
	any
> =>
	Effect.gen(function* () {
		if (upload.size > config.maxBytes)
			return yield* new PayloadTooLarge({ limitBytes: config.maxBytes });
		if (!accepts(config.types, upload.contentType))
			return yield* unsupported(upload.filename, upload.contentType, config.types);
		const key = newKey(prefix, safeName(upload.filename));
		const resource = config.resource as unknown as BucketResource<string> & {
			readonly presignUpload: (
				key: string,
				options: { contentType: string; size: number },
			) => Effect.Effect<PresignedUpload, BlobError, any>;
		};
		const presigned = yield* resource.presignUpload(key, {
			contentType: upload.contentType,
			size: upload.size,
		});
		const { exp, sig } = yield* signBlob(config.bucket, key, CLAIM_EXPIRES_IN, {
			method: "CLAIM",
		});
		return { ...presigned, key, token: `${exp}.${sig}.${key}` };
	});

const badUpload = () => new BadRequest({ message: "That upload isn't valid or has expired" });

/** The key a claim token stands for, when `APP_KEY` signed it for this field and it hasn't expired. */
const claimedKey = (config: AttachmentConfig, prefix: string, token: string) =>
	Effect.gen(function* () {
		const [exp, sig, ...rest] = token.split(".");
		const key = rest.join(".");
		if (!exp || !sig || !key.startsWith(prefix) || !fromBase64Url(sig)) return yield* badUpload();
		const left = yield* verifyBlob(config.bucket, key, { exp, sig }, { method: "CLAIM" });
		if (left === undefined) return yield* badUpload();
		return key;
	});

const head = (stream: Stream.Stream<Uint8Array, BlobError>) =>
	Effect.map(Stream.runHead(stream), (chunk) =>
		Option.getOrElse(chunk, () => new Uint8Array(0)).subarray(0, 16),
	);

/**
 * Writes `value` for the field whose keys start with `prefix`: checks it,
 * puts a file in the bucket, and gives the input as stored, with the key it
 * wrote when it wrote one (to delete if the row isn't saved).
 */
export const resolve = (
	config: AttachmentConfig,
	prefix: string,
	value: AttachmentInput,
): Effect.Effect<
	{ readonly value: AttachmentInput; readonly written?: string },
	AttachmentError,
	any
> =>
	Effect.gen(function* () {
		const source = value[PENDING];
		if (source._tag === "Stored") return { value };
		const blob = yield* config.resource;
		if (source._tag === "File") {
			const { file } = source;
			if (file.size > config.maxBytes)
				return yield* new PayloadTooLarge({ limitBytes: config.maxBytes });
			const bytes = new Uint8Array(yield* Effect.promise(() => file.arrayBuffer()));
			const type = trustedType(bytes.subarray(0, 16), file.type);
			if (!accepts(config.types, type)) return yield* unsupported(file.name, type, config.types);
			const filename = safeName(file);
			const key = newKey(prefix, filename);
			yield* blob.put(key, bytes, { contentType: type });
			const stored = { key, filename, size: bytes.byteLength, contentType: type };
			return { value: input({ _tag: "Stored", stored }), written: key };
		}
		const key = yield* claimedKey(config, prefix, source.token);
		const opened = yield* blob.open(key);
		if (Option.isNone(opened)) return yield* badUpload();
		const object = opened.value;
		const filename = key.slice(key.lastIndexOf("/") + 1);
		// A file that fails its checks is never attached: it goes now.
		const reject = <E>(error: E) =>
			Effect.andThen(Effect.ignore(blob.delete(key)), Effect.fail(error));
		if (object.size > config.maxBytes)
			return yield* reject(new PayloadTooLarge({ limitBytes: config.maxBytes }));
		const type = trustedType(yield* head(object.stream), object.contentType ?? "");
		if (!accepts(config.types, type))
			return yield* reject(unsupported(filename, type, config.types));
		const stored = { key, filename, size: object.size, contentType: type };
		return { value: input({ _tag: "Stored", stored }) };
	});

/**
 * Deletes `keys` from the field's bucket once the transaction commits, or
 * now outside one. A failed delete logs a warning: the row is saved already.
 */
export const deleteLater = (
	config: AttachmentConfig,
	keys: readonly string[],
	later: Effect.Effect<void, unknown>[] | undefined,
): Effect.Effect<void, never, any> =>
	Effect.gen(function* () {
		if (keys.length === 0) return;
		const blob = yield* config.resource;
		const run = Effect.forEach(
			keys,
			(key) =>
				blob
					.delete(key)
					.pipe(
						Effect.catch((error) =>
							Effect.logWarning(`Couldn't delete Attachment ${config.bucket}/${key}`, error),
						),
					),
			{ discard: true },
		);
		if (later) later.push(run);
		else yield* run;
	});

/** The Attachment fields of the App's Models, by bucket and then by key prefix. */
const registry = new Map<string, Map<string, AttachmentConfig>>();

/** Lets the blob route find the field `prefix` belongs to. */
export const register = (prefix: string, config: AttachmentConfig) => {
	const fields = registry.get(config.bucket) ?? new Map<string, AttachmentConfig>();
	fields.set(prefix, config);
	registry.set(config.bucket, fields);
};

/** The Attachment field `key` in `bucket` belongs to, and the Variant it names, if any. */
export const findAttachment = (
	bucket: string,
	key: string,
):
	| { readonly config: AttachmentConfig; readonly original: string; readonly variant?: string }
	| undefined => {
	const fields = registry.get(bucket);
	if (!fields) return undefined;
	const match = /^variants\/([^/]+)\/(.+)$/.exec(key);
	const original = match ? match[2]! : key;
	const parts = original.split("/");
	const config = fields.get(`${parts[0]}/${parts[1]}/`);
	if (!config) return undefined;
	return match ? { config, original, variant: match[1]! } : { config, original };
};
