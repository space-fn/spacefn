/**
 * Encryption at rest: AES-256-GCM with the App's key, `APP_KEY`. A Model
 * field of `Crypt.encrypted(schema)` is stored encrypted and read back
 * decrypted; `Crypt.encrypt` and `Crypt.decrypt` cover other values.
 *
 * ```ts
 * // infra/env.ts: the keys are secrets, exported from infra/ and in the App's uses
 * export const AppKey = Crypt.Key;
 * export const AppPreviousKeys = Crypt.PreviousKeys;
 * // a Model
 * api_token: Crypt.encrypted(Schema.String),
 * ```
 *
 * To rotate, `space key:generate --rotate` makes a new `APP_KEY` and moves the
 * old one to `APP_PREVIOUS_KEYS`, which still decrypt what it encrypted.
 */
import {
	Context,
	Effect,
	Layer,
	Option,
	Redacted,
	Schema,
	SchemaIssue,
	SchemaTransformation,
} from "effect";
import { Aead, SecureRandom } from "effect/crypto";
import { Model as EffectModel, type VariantSchema } from "effect/schema";

import { fromBase64Url, randomBytes, toBase64Url } from "../auth/encoding.ts";
import { Env } from "../env.ts";
import { SpaceError } from "../http/errors.ts";

/** The App's key: 32 random bytes, base64url, as `space key:generate` writes it. */
export const Key = Env.secret("APP_KEY");

/** Keys that decrypt but no longer encrypt, comma-separated, newest first. */
export const PreviousKeys = Env.secret("APP_PREVIOUS_KEYS", { optional: true });

const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const VERSION = "v1";

/** What `Crypt.decrypt` fails with: text no key decrypts, or that isn't ciphertext. */
export class DecryptError extends Schema.TaggedError<DecryptError>()("DecryptError", {
	message: Schema.String,
}) {}

/** A new key for `APP_KEY`. */
export const generateKey = (): string => toBase64Url(randomBytes(KEY_BYTES));

const keyError = (message: string) =>
	new SpaceError({
		code: "CRYPT_KEY",
		message,
		file: "infra/app.ts",
		hint: "Run space key:generate. Export Crypt.Key (and Crypt.PreviousKeys) from an infra/ file, and list them in the App's uses.",
	});

let aead: Aead.Aead["Service"] | undefined;
/** The WebCrypto Aead, built once: it caches each key's CryptoKey. */
const aeadService = Effect.suspend(() =>
	aead
		? Effect.succeed(aead)
		: Effect.map(
				Effect.scoped(
					Layer.build(Aead.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto))),
				),
				(context) => (aead = Context.get(context, Aead.Aead)),
			),
);

const keys = new Map<string, Aead.Key>();
const keyOf = (text: string, name = "APP_KEY") =>
	Effect.suspend(() => {
		const known = keys.get(text);
		if (known) return Effect.succeed(known);
		const bytes = fromBase64Url(text);
		if (!bytes || bytes.length !== KEY_BYTES)
			return Effect.die(keyError(`${name} isn't a key: 32 bytes, base64url`));
		return Aead.key(Aead.aes256Gcm, bytes).pipe(
			Effect.orDie,
			Effect.tap((key) => Effect.sync(() => keys.set(text, key))),
		);
	});

/** The text of the current key, then of the previous ones. */
const keyTexts = Effect.gen(function* () {
	const current = yield* Effect.serviceOption(Key);
	if (Option.isNone(current)) return yield* Effect.die(keyError("This App has no APP_KEY"));
	const previous = Option.getOrUndefined(yield* Effect.serviceOption(PreviousKeys));
	return [Redacted.value(current.value), ...(previous ? Redacted.value(previous).split(",") : [])]
		.map((text) => text.trim())
		.filter((text) => text !== "");
});

const keyName = (index: number) => (index === 0 ? "APP_KEY" : `Key ${index} of APP_PREVIOUS_KEYS`);

/** The current key, then the previous ones. */
const appKeys = Effect.flatMap(keyTexts, (texts) =>
	Effect.forEach(texts, (text, index) => keyOf(text, keyName(index))),
);

/**
 * The bytes of `APP_KEY`, then of `APP_PREVIOUS_KEYS`, for a signature made
 * with the App's key, such as a signed blob URL. Dies without `APP_KEY`.
 */
export const keyBytes: Effect.Effect<readonly Uint8Array[]> = Effect.flatMap(keyTexts, (texts) =>
	Effect.forEach(texts, (text, index) => {
		const bytes = fromBase64Url(text);
		return !bytes || bytes.length !== KEY_BYTES
			? Effect.die(keyError(`${keyName(index)} isn't a key: 32 bytes, base64url`))
			: Effect.succeed(bytes);
	}),
);

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** `context` as associated data: authenticated with the ciphertext, not stored in it. */
const aadOf = (context: string | undefined) =>
	context === undefined ? undefined : encoder.encode(context);

/**
 * Encrypts `plaintext` with `APP_KEY`: `v1.<nonce>.<ciphertext>`, base64url.
 * Each call draws a fresh nonce, so equal values encrypt differently. A
 * `context`, such as `users.api_token:42`, binds the ciphertext to where it
 * belongs: it decrypts only with the same `context`, so it can't be moved.
 */
export const encrypt = (plaintext: string, context?: string): Effect.Effect<string> =>
	Effect.gen(function* () {
		const [key] = yield* appKeys;
		const nonce = randomBytes(NONCE_BYTES);
		const service = yield* aeadService;
		const sealed = yield* service
			.encrypt(key!, encoder.encode(plaintext), { nonce, aad: aadOf(context) })
			.pipe(Effect.orDie);
		return `${VERSION}.${toBase64Url(nonce)}.${toBase64Url(sealed)}`;
	});

/** Decrypts what {@link encrypt} gave, with `APP_KEY` or one of `APP_PREVIOUS_KEYS`, and the same `context`. */
export const decrypt = (
	ciphertext: string,
	context?: string,
): Effect.Effect<string, DecryptError> =>
	Effect.gen(function* () {
		const [version, nonceText, sealedText, ...rest] = ciphertext.split(".");
		const nonce = fromBase64Url(nonceText ?? "");
		const sealed = fromBase64Url(sealedText ?? "");
		if (version !== VERSION || rest.length > 0 || !nonce || !sealed)
			return yield* new DecryptError({ message: "Not a Crypt ciphertext" });
		const service = yield* aeadService;
		for (const key of yield* appKeys) {
			const opened = yield* Effect.option(
				service.decrypt(key, sealed, { nonce, aad: aadOf(context) }),
			);
			if (Option.isSome(opened)) return decoder.decode(opened.value);
		}
		return yield* new DecryptError({ message: "No key decrypts it: was APP_KEY rotated away?" });
	});

/** The encrypted form of a value of `schema`: its JSON, encrypted, bound to `context` when given. */
export const ciphertext = <S extends Schema.Top>(schema: S, context?: string) =>
	Schema.String.pipe(
		Schema.decodeTo(
			Schema.fromJsonString(schema),
			SchemaTransformation.transformEffect({
				decode: (text: string, options) =>
					decrypt(text, context).pipe(
						Effect.mapError(
							(error) => new SchemaIssue.InvalidValue({ message: error.message }, text, options),
						),
					),
				encode: (json: string) => encrypt(json, context),
			}),
		),
	);

/**
 * A Model field stored encrypted with `APP_KEY`, and read back decrypted:
 * handlers and the browser see the value. It can't be searched, since equal
 * values encrypt differently.
 *
 * A `context`, such as `"shops.url"`, binds the stored text to the column: it
 * decrypts nowhere else, so whoever can write the database can't move one
 * encrypted column's value into another. Choose it when you add the field:
 * values stored without it, or with another, no longer decrypt.
 *
 * ```ts
 * class Shop extends Model.Class<Shop>("Shop")({ ..., url: Crypt.encrypted(Schema.String, "shops.url") }, ...)
 * ```
 *
 * `{ sensitive: true }` also keeps it out of the Model's JSON, as
 * `Model.Sensitive` does: a secret the server reads but never sends.
 *
 * ```ts
 * secret: Crypt.encrypted(Schema.String, { context: "two_factor.secret", sensitive: true }),
 * ```
 */
export function encrypted<S extends Schema.Top>(
	schema: S,
	options: EncryptedOptions & { readonly sensitive: true },
): VariantSchema.Field<{
	readonly select: Stored<S>;
	readonly insert: Stored<S>;
	readonly update: Stored<S>;
}>;
export function encrypted<S extends Schema.Top>(
	schema: S,
	options?: string | EncryptedOptions,
): VariantSchema.Field<{
	readonly select: Stored<S>;
	readonly insert: Stored<S>;
	readonly update: Stored<S>;
	readonly json: S;
	readonly jsonCreate: S;
	readonly jsonUpdate: S;
}>;
export function encrypted<S extends Schema.Top>(
	schema: S,
	options?: string | EncryptedOptions,
): VariantSchema.Field<any> {
	const { context, sensitive } =
		typeof options === "string" ? { context: options } : (options ?? {});
	const stored = ciphertext(schema, context);
	const db = { select: stored, insert: stored, update: stored };
	return EffectModel.Field(
		sensitive === true ? db : { ...db, json: schema, jsonCreate: schema, jsonUpdate: schema },
	);
}

/** The ciphertext column a `Crypt.encrypted` field of `S` is stored in. */
type Stored<S extends Schema.Top> = ReturnType<typeof ciphertext<S>>;

/** How `Crypt.encrypted` stores a field. */
export interface EncryptedOptions {
	/** Binds the stored text to the column, such as `"shops.url"`: it decrypts nowhere else. */
	readonly context?: string;
	/** Keeps the field out of the Model's JSON, so it never reaches the browser. Default `false`. */
	readonly sensitive?: boolean;
}

/** Encryption with the App's key: `Crypt.encrypted` Model fields, `Crypt.encrypt` and `Crypt.decrypt`. */
export const Crypt = {
	encrypted,
	encrypt,
	decrypt,
	generateKey,
	Key,
	PreviousKeys,
} as const;
