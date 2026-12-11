/**
 * An S3 SigV4 presigned PUT, written on Web Crypto so neither a Worker nor
 * Bun needs an AWS SDK for one signature. Bun's own `S3Client.presign` can't
 * sign `content-length`, which `presignUpload` promises.
 */
import { Clock, Effect } from "effect";

import type { BlobUpload, PresignedUpload } from "./blob.ts";

/** Where an upload goes, and the key that signs it. */
export interface S3Target {
	readonly endpoint: string;
	readonly bucket: string;
	/** `auto` on R2. */
	readonly region: string;
	readonly accessKeyId: string;
	readonly secretAccessKey: string;
}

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
 * A PUT of `upload` to `key` in `target`'s bucket, path-style, for
 * `expiresIn` seconds, with its `content-type` and `content-length` signed in
 * so the store refuses any other.
 */
export const presignS3Put = (
	target: S3Target,
	key: string,
	{ contentType, size, expiresIn }: BlobUpload & { readonly expiresIn: number },
): Effect.Effect<PresignedUpload> =>
	Effect.gen(function* () {
		const amzDate = new Date(yield* Clock.currentTimeMillis)
			.toISOString()
			.replace(/[-:]|\.\d{3}/g, "");
		const date = amzDate.slice(0, 8);
		const scope = `${date}/${target.region}/s3/aws4_request`;
		const endpoint = new URL(target.endpoint);
		// Under `alchemy dev` the endpoint has a path of its own, `/cdn-cgi/local/r2/s3`.
		const base = endpoint.pathname.replace(/\/$/, "");
		const path = `${base}/${uriEncode(target.bucket)}/${key.split("/").map(uriEncode).join("/")}`;
		const signedHeaders = "content-length;content-type;host";
		const query = [
			["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
			["X-Amz-Credential", `${target.accessKeyId}/${scope}`],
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
			let signingKey = await hmac(encoder.encode(`AWS4${target.secretAccessKey}`), date);
			for (const part of [target.region, "s3", "aws4_request"])
				signingKey = await hmac(signingKey, part);
			return hex(await hmac(signingKey, toSign));
		});
		return {
			url: `${endpoint.origin}${path}?${query}&X-Amz-Signature=${signature}`,
			headers: { "content-type": contentType, "content-length": String(size) },
		};
	});
