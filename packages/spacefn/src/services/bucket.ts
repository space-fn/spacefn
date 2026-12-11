import { Config, Context, Duration, Effect, Layer, Option } from "effect";

import type { DurationInput } from "../duration.ts";
import {
	INFRA,
	resourceInfo,
	type Resource,
	type ResourceId,
	type ResourceInfo,
} from "../resource.ts";
import { signedBlobUrl } from "./blob-url.ts";
import {
	BlobError,
	download,
	memoryBlob,
	type Blob,
	type BlobBody,
	type BlobListOptions,
	type BlobPut,
	type BlobPutOptions,
	type BlobShape,
	type BlobUpload,
	type OpenedBlob,
	type PresignedUpload,
} from "./blob.ts";

export interface BucketShape {
	/** The objects of the bucket named `name`. */
	readonly open: (name: string) => BlobShape;
}

export interface BucketInfo<Name extends string = string> extends ResourceInfo<"bucket", Name> {
	/** Its binding, e.g. `BUCKET_UPLOADS`. */
	readonly binding: string;
	/** Browsers may upload to it directly, with `presignUpload`: the deploy sets up the store for that. */
	readonly directUploads: boolean;
}

export interface BucketOptions {
	/**
	 * Lets browsers send files straight to the store with `presignUpload`,
	 * instead of through the App. On R2 and S3 the deploy adds a CORS rule
	 * for PUT, and on R2 an S3 API token for the App to sign with.
	 */
	readonly directUploads?: boolean;
}

export interface BucketPresignUploadOptions extends BlobUpload {
	/** How long the upload URL works. 15 minutes by default. */
	readonly expiresIn?: DurationInput;
}

/** `presignUpload`, on a bucket made with `{ directUploads: true }` only. */
export type DirectUploads<Name extends string, Options> = Options extends {
	readonly directUploads: true;
}
	? {
			/**
			 * A PUT for the browser to send a file of this type and size to
			 * `key`: S3's or R2's own presigned URL, or on Bun the App's
			 * `/_space/blob/<bucket>/<key>` signed with `APP_KEY`. The store
			 * refuses another type or size.
			 */
			readonly presignUpload: (
				key: string,
				options: BucketPresignUploadOptions,
			) => Effect.Effect<PresignedUpload, BlobError, Id<Name>>;
		}
	: {};

type Id<Name extends string> = ResourceId<`bucket:${Name}`>;

/**
 * A bucket, the **Resource** `Bucket.make` declares in `infra/storage.ts`:
 * `yield* Uploads.put(key, file)`. Its layer is built on the Platform's Bucket Capability.
 */
export type BucketResource<Name extends string> = Context.Service<Id<Name>, BlobShape> &
	Resource<BucketInfo<Name>> & {
		/** Bytes, text, or a stream with its `size`: a large upload streams to the store. */
		readonly put: BlobPut<Id<Name>>;
		/** The whole object in memory. */
		readonly get: (key: string) => Effect.Effect<Option.Option<Blob>, BlobError, Id<Name>>;
		/** The object as a stream with its size, for large ones. */
		readonly open: (key: string) => Effect.Effect<Option.Option<OpenedBlob>, BlobError, Id<Name>>;
		readonly delete: (key: string) => Effect.Effect<void, BlobError, Id<Name>>;
		readonly list: (
			options?: BlobListOptions,
		) => Effect.Effect<ReadonlyArray<string>, BlobError, Id<Name>>;
		/**
		 * A link to `key` that works without a session until `expiresIn` has
		 * passed: the App's own `/_space/blob/<bucket>/<key>?exp=…&sig=…`, signed
		 * with `APP_KEY`, relative to the App's origin. The route serves the
		 * object as {@link Bucket.download} does.
		 */
		readonly signedUrl: (
			key: string,
			options: BucketSignedUrlOptions,
		) => Effect.Effect<string, never, Id<Name>>;
		/**
		 * The public URL of `key`, for a bucket the world may read: `AWS_URL`
		 * (Laravel Cloud sets it for a public bucket), then the bucket's name and the key.
		 * Fails when `AWS_URL` is unset: use {@link signedUrl} for private files.
		 */
		readonly url: (key: string) => Effect.Effect<string, BlobError>;
		readonly layer: Layer.Layer<Id<Name>, never, Bucket>;
	};

export interface BucketSignedUrlOptions {
	/** How long the link works, e.g. `"15 minutes"`. */
	readonly expiresIn: DurationInput;
	/** Show it in the page when its type allows (`Bucket.download`'s `inline`), instead of saving it. */
	readonly inline?: boolean;
}

/**
 * `BUCKET_UPLOADS` gives `BUCKET_UPLOADS_S3`: on Cloudflare, the R2 S3 API
 * token a bucket with `directUploads` signs its upload URLs with.
 */
export const bucketUploadsBinding = (binding: string) => `${binding}_S3`;

/** How long an upload URL works when `presignUpload` isn't told. */
const UPLOAD_EXPIRES_IN: DurationInput = "15 minutes";

const presignUpload = (
	name: string,
	bucket: BlobShape,
	key: string,
	{ contentType, size, expiresIn = UPLOAD_EXPIRES_IN }: BucketPresignUploadOptions,
): Effect.Effect<PresignedUpload, BlobError> => {
	if (key === "" || !Number.isSafeInteger(size) || size < 0)
		return Effect.fail(
			new BlobError({
				operation: "put",
				key,
				cause: new Error(key === "" ? "An object key can't be empty" : `Not a size: ${size}`),
			}),
		);
	const headers = { "content-type": contentType, "content-length": String(size) };
	if (bucket.presignPut) {
		const seconds = Math.ceil(Duration.toSeconds(Duration.fromInputUnsafe(expiresIn)));
		return bucket.presignPut(key, { contentType, size, expiresIn: seconds });
	}
	return Effect.map(
		signedBlobUrl(name, key, expiresIn, { method: "PUT", contentType, size }),
		(url) => ({ url, headers }),
	);
};

/** `key`'s path in a URL: each segment escaped, the slashes kept. */
const urlPath = (key: string) => key.split("/").map(encodeURIComponent).join("/");

/** `key` under `AWS_URL`, where each bucket keeps its objects under `<name>/`. */
const publicUrl = (name: string, key: string): Effect.Effect<string, BlobError> =>
	Effect.gen(function* () {
		const base = yield* Config.option(Config.String("AWS_URL")).pipe(
			Effect.mapError((cause) => new BlobError({ operation: "url", key, cause })),
		);
		if (Option.isNone(base))
			return yield* new BlobError({
				operation: "url",
				key,
				cause: new Error("AWS_URL is not set: give a private file a signedUrl instead"),
			});
		return `${base.value.replace(/\/+$/, "")}/${name}/${urlPath(key)}`;
	});

/** `uploads` gives `BUCKET_UPLOADS`. */
export const bucketBinding = (name: string) =>
	`BUCKET_${name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;

/**
 * The Bucket Capability: R2 on Cloudflare, a directory per bucket
 * on Bun. Apps reach a bucket through its Resource, `Bucket.make`.
 */
export class Bucket extends Context.Service<Bucket, BucketShape>()("spacefn/Bucket") {
	/**
	 * Declares a bucket, in `infra/storage.ts`. The name is lowercase letters,
	 * digits and `-`. Only the Apps that list it in `uses` may reach it.
	 *
	 * ```ts
	 * export const Uploads = Bucket.make("uploads");
	 * yield* Uploads.put(`avatars/${user.id}`, bytes, { contentType: "image/png" });
	 * ```
	 */
	static readonly make = <const Name extends string, const Options extends BucketOptions = {}>(
		name: Name,
		options?: Options,
	): BucketResource<Name> & DirectUploads<Name, Options> => {
		if (!/^[a-z0-9][a-z0-9-]*$/.test(name))
			throw new Error(`Bucket name ${JSON.stringify(name)}: use lowercase letters, digits and -`);
		const service = Context.Service<Id<Name>, BlobShape>(`spacefn/bucket/${name}`);
		const directUploads = options?.directUploads === true;
		return Object.assign(service, {
			[INFRA]: resourceInfo("bucket", name, { binding: bucketBinding(name), directUploads }),
			put: (key: string, body: BlobBody, options?: BlobPutOptions & { readonly size?: number }) =>
				service.use((bucket) => bucket.put(key, body, options)),
			get: (key: string) => service.use((bucket) => bucket.get(key)),
			open: (key: string) => service.use((bucket) => bucket.open(key)),
			delete: (key: string) => service.use((bucket) => bucket.delete(key)),
			list: (options?: BlobListOptions) => service.use((bucket) => bucket.list(options)),
			url: (key: string) => publicUrl(name, key),
			signedUrl: (key: string, options: BucketSignedUrlOptions) =>
				service.use(() =>
					Effect.map(signedBlobUrl(name, key, options.expiresIn, { method: "GET" }), (url) =>
						options.inline ? `${url}&inline=1` : url,
					),
				),
			...(directUploads
				? {
						presignUpload: (key: string, upload: BucketPresignUploadOptions) =>
							service.use((bucket) => presignUpload(name, bucket, key, upload)),
					}
				: {}),
			layer: Layer.effect(
				service,
				Effect.gen(function* () {
					return (yield* Bucket).open(name);
				}),
			),
		}) as unknown as BucketResource<Name> & DirectUploads<Name, Options>;
	};

	/**
	 * The response that serves a stored object to a browser without letting
	 * it run: a download unless `inline` asks to show a type a browser only
	 * displays, with a sandbox policy. See {@link download}.
	 */
	static readonly download = download;

	/** A Map per bucket. */
	static readonly memory: Layer.Layer<Bucket> = Layer.sync(Bucket, () => {
		const buckets = new Map<string, BlobShape>();
		return {
			open: (name) => {
				const existing = buckets.get(name);
				if (existing) return existing;
				const created = memoryBlob();
				buckets.set(name, created);
				return created;
			},
		};
	});
}
