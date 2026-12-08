/**
 * Blob URLs signed with the App's key: what `Bucket.signedUrl` makes and the
 * App's blob route (`/_space/blob/:bucket/*`) checks.
 */
import { Clock, Duration, Effect, Option } from "effect";
import { Mac } from "effect/crypto";

import { hmacSign, hmacVerify } from "../auth/crypto.ts";
import { fromBase64Url, toBase64Url } from "../auth/encoding.ts";
import type { DurationInput } from "../duration.ts";
import { Key, keyBytes } from "./crypt.ts";

/** Where the App serves its buckets' objects. */
export const BLOB_PATH = "/_space/blob";

/**
 * What a signature lets its holder do: read the object, write it with this
 * type and size, or claim an object they uploaded for an Attachment.
 */
export type BlobGrant =
	| { readonly method: "GET" }
	| { readonly method: "CLAIM" }
	| { readonly method: "PUT"; readonly contentType: string; readonly size: number };

const encoder = new TextEncoder();
/** Signing keys are derived from `APP_KEY`, so a blob signature can't stand for anything else made with it. */
const LABEL = encoder.encode("spacefn/blob-url/v1");

const signingKey = (appKey: Uint8Array) => hmacSign(Mac.hmacSha256, appKey, LABEL);

const message = (bucket: string, key: string, expires: number, grant: BlobGrant) =>
	encoder.encode(
		JSON.stringify(
			grant.method === "PUT"
				? [grant.method, bucket, key, expires, grant.contentType, grant.size]
				: [grant.method, bucket, key, expires],
		),
	);

/** The path of `key` in `bucket`: the key is one segment, its `/` encoded. */
export const blobPath = (bucket: string, key: string) =>
	`${BLOB_PATH}/${bucket}/${encodeURIComponent(key)}`;

/** `key` and `bucket` back out of a blob route's path, or `undefined` for one that isn't. */
export const parseBlobPath = (
	pathname: string,
): { readonly bucket: string; readonly key: string } | undefined => {
	if (!pathname.startsWith(`${BLOB_PATH}/`)) return undefined;
	const rest = pathname.slice(BLOB_PATH.length + 1);
	const slash = rest.indexOf("/");
	if (slash <= 0) return undefined;
	try {
		const key = decodeURIComponent(rest.slice(slash + 1));
		return key === "" ? undefined : { bucket: rest.slice(0, slash), key };
	} catch {
		return undefined;
	}
};

/**
 * `?exp=<epoch seconds>&sig=<signature>` for `grant` on `key` in `bucket`,
 * valid for `expiresIn`. Dies without `APP_KEY`.
 */
export const signBlob = (
	bucket: string,
	key: string,
	expiresIn: DurationInput,
	grant: BlobGrant,
): Effect.Effect<{ readonly exp: number; readonly sig: string }> =>
	Effect.gen(function* () {
		const now = yield* Clock.currentTimeMillis;
		const exp = Math.ceil((now + Duration.toMillis(Duration.fromInputUnsafe(expiresIn))) / 1000);
		const [current] = yield* keyBytes;
		const tag = yield* hmacSign(
			Mac.hmacSha256,
			yield* signingKey(current!),
			message(bucket, key, exp, grant),
		);
		return { exp, sig: toBase64Url(tag) };
	});

/** The App's URL for `grant` on `key` in `bucket`, relative to its origin. */
export const signedBlobUrl = (
	bucket: string,
	key: string,
	expiresIn: DurationInput,
	grant: BlobGrant,
): Effect.Effect<string> =>
	Effect.map(
		signBlob(bucket, key, expiresIn, grant),
		({ exp, sig }) => `${blobPath(bucket, key)}?exp=${exp}&sig=${sig}`,
	);

/**
 * How many seconds the signed URL has left, or `undefined` when it is
 * expired, malformed or not signed by `APP_KEY` or one of `APP_PREVIOUS_KEYS`
 * for `grant`. An App without `APP_KEY` accepts none.
 */
export const verifyBlob = (
	bucket: string,
	key: string,
	params: { readonly exp: string | null; readonly sig: string | null },
	grant: BlobGrant,
): Effect.Effect<number | undefined> =>
	Effect.gen(function* () {
		if (!params.exp || !/^\d{1,12}$/.test(params.exp) || !params.sig) return undefined;
		const tag = fromBase64Url(params.sig);
		if (!tag) return undefined;
		const exp = Number(params.exp);
		const left = exp - (yield* Clock.currentTimeMillis) / 1000;
		if (left <= 0) return undefined;
		if (Option.isNone(yield* Effect.serviceOption(Key))) return undefined;
		const data = message(bucket, key, exp, grant);
		for (const appKey of yield* keyBytes)
			if (yield* hmacVerify(Mac.hmacSha256, yield* signingKey(appKey), tag, data))
				return Math.max(1, Math.floor(left));
		return undefined;
	});
