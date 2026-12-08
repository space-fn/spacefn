/**
 * R2's own upload URLs: an S3 SigV4 presigned PUT, signed with the bucket's
 * S3 API token (Alchemy's `R2.S3Credentials`). Written here, on Web Crypto,
 * so a Worker doesn't need an AWS SDK for one signature.
 */
import { Clock, Effect, Schema } from "effect";
import type { BlobUpload, PresignedUpload } from "spacefn";

/** What `R2.S3Credentials` gives the Worker, as JSON in its `<BINDING>_S3` binding. */
export const R2S3Credentials = Schema.Struct({
	endpoint: Schema.String,
	bucketName: Schema.String,
	accessKeyId: Schema.String,
	secretAccessKey: Schema.String,
});
export type R2S3Credentials = typeof R2S3Credentials.Type;

const encoder = new TextEncoder();

/** RFC 3986 encoding, as SigV4 wants it: `encodeURIComponent` leaves `!'()*`. */
const uriEncode = (value: string) =>
	encodeURIComponent(value).replace(
		/[!'()*]/g,
		(c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
	);

const hex = (bytes: ArrayBuffer) =>
	Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");

const hmac = async (key: Uint8Array<ArrayBuffer> | ArrayBuffer, data: string) =>
	crypto.subtle.sign(
		"HMAC",
		await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]),
		encoder.encode(data),
	);

/**
 * A PUT of `upload` to `key`, for `expiresIn` seconds, with its
 * `content-type` and `content-length` signed in so R2 refuses any other.
 */
export const presignR2Put = (
	credentials: R2S3Credentials,
	key: string,
	{ contentType, size, expiresIn }: BlobUpload & { readonly expiresIn: number },
): Effect.Effect<PresignedUpload> =>
	Effect.gen(function* () {
		const amzDate = new Date(yield* Clock.currentTimeMillis)
			.toISOString()
			.replace(/[-:]|\.\d{3}/g, "");
		const date = amzDate.slice(0, 8);
		const scope = `${date}/auto/s3/aws4_request`;
		const endpoint = new URL(credentials.endpoint);
		// Under `alchemy dev` the endpoint has a path of its own, `/cdn-cgi/local/r2/s3`.
		const base = endpoint.pathname.replace(/\/$/, "");
		const path = `${base}/${uriEncode(credentials.bucketName)}/${key.split("/").map(uriEncode).join("/")}`;
		const signedHeaders = "content-length;content-type;host";
		const query = [
			["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
			["X-Amz-Credential", `${credentials.accessKeyId}/${scope}`],
			["X-Amz-Date", amzDate],
			["X-Amz-Expires", String(expiresIn)],
			["X-Amz-SignedHeaders", signedHeaders],
			["x-id", "PutObject"],
		]
			.map(([name, value]) => `${uriEncode(name!)}=${uriEncode(value!)}`)
			.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)) // by code point, as SigV4 wants
			.join("&");
		const canonical = [
			"PUT",
			path,
			query,
			`content-length:${size}\ncontent-type:${contentType.trim()}\nhost:${endpoint.host}\n`,
			signedHeaders,
			"UNSIGNED-PAYLOAD",
		].join("\n");
		const signature = yield* Effect.promise(async () => {
			const digest = hex(await crypto.subtle.digest("SHA-256", encoder.encode(canonical)));
			const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, digest].join("\n");
			let signingKey = await hmac(encoder.encode(`AWS4${credentials.secretAccessKey}`), date);
			for (const part of ["auto", "s3", "aws4_request"]) signingKey = await hmac(signingKey, part);
			return hex(await hmac(signingKey, toSign));
		});
		return {
			url: `${endpoint.origin}${path}?${query}&X-Amz-Signature=${signature}`,
			headers: { "content-type": contentType, "content-length": String(size) },
		};
	});
