import * as Credentials from "@distilled.cloud/aws/Credentials";
import * as Region from "@distilled.cloud/aws/Region";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Stream } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { Bucket } from "spacefn";

import { bucketLayer, clients, PART_SIZE, partSize } from "../../src/aws/storage.ts";

// What a Function's environment holds; nothing here reaches AWS.
Object.assign(process.env, {
	AWS_REGION: "us-east-1",
	AWS_ACCESS_KEY_ID: "test",
	AWS_SECRET_ACCESS_KEY: "test",
	BUCKET_UPLOADS: "app-uploads",
});

const buckets = bucketLayer.pipe(Layer.provide(clients));

describe("S3 buckets", () => {
	it.effect("presign a short GET for the blob route to redirect to", () =>
		Effect.gen(function* () {
			const blob = (yield* Bucket).open("uploads");
			const url = new URL(yield* blob.presignGet!("avatars/a b.png", 60));
			expect(url.origin).toBe("https://app-uploads.s3.us-east-1.amazonaws.com");
			expect(url.pathname).toBe("/avatars/a%20b.png");
			expect(url.searchParams.get("X-Amz-Expires")).toBe("60");
			expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
		}).pipe(Effect.provide(buckets)),
	);

	it.effect("presign a PUT with its type and size signed in", () =>
		Effect.gen(function* () {
			const blob = (yield* Bucket).open("uploads");
			const upload = yield* blob.presignPut!("clips/1.mp4", {
				contentType: "video/mp4",
				size: 1234,
				expiresIn: 900,
			});
			const url = new URL(upload.url);
			expect(url.origin + url.pathname).toBe(
				"https://app-uploads.s3.us-east-1.amazonaws.com/clips/1.mp4",
			);
			expect(url.searchParams.get("X-Amz-Expires")).toBe("900");
			expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("content-length;content-type;host");
			expect(upload.headers).toEqual({ "content-type": "video/mp4", "content-length": "1234" });
		}).pipe(Effect.provide(buckets)),
	);
});

/** S3 answering a multipart upload, recording what it was sent. */
const s3 = (sent: { method: string; url: URL; size: number }[], failPart?: number) =>
	bucketLayer.pipe(
		Layer.provide([
			Credentials.fromEnv(),
			Region.fromEnv(),
			Layer.succeed(
				HttpClient.HttpClient,
				HttpClient.make((request) =>
					Effect.gen(function* () {
						const url = new URL(request.url);
						const body = request.body;
						const size =
							body._tag === "Uint8Array"
								? body.body.byteLength
								: body._tag === "Stream"
									? (yield* Stream.runCollect(body.stream)).reduce((n, c) => n + c.byteLength, 0)
									: 0;
						sent.push({ method: request.method, url, size });
						const xml = (text: string) =>
							new Response(`<?xml version="1.0" encoding="UTF-8"?>${text}`, {
								headers: { "content-type": "application/xml" },
							});
						const part = url.searchParams.get("partNumber");
						const response = url.searchParams.has("uploads")
							? xml(
									"<InitiateMultipartUploadResult><UploadId>up-1</UploadId></InitiateMultipartUploadResult>",
								)
							: part === String(failPart)
								? new Response("<Error><Code>AccessDenied</Code></Error>", { status: 403 })
								: part
									? new Response(null, { headers: { etag: `"etag-${part}"` } })
									: xml(
											"<CompleteMultipartUploadResult><ETag>x</ETag></CompleteMultipartUploadResult>",
										);
						return HttpClientResponse.fromWeb(request, response);
					}).pipe(Effect.orDie),
				),
			),
		]),
	);

/** `size` zero bytes, in uneven chunks. */
const zeros = (size: number) => {
	const chunk = new Uint8Array(3_000_001);
	const chunks: Uint8Array[] = [];
	for (let left = size; left > 0; left -= chunk.byteLength)
		chunks.push(chunk.subarray(0, Math.min(left, chunk.byteLength)));
	return Stream.fromIterable(chunks);
};

describe("S3 multipart uploads", () => {
	it("sizes parts so 10,000 of them hold the object", () => {
		expect(partSize(1)).toBe(PART_SIZE);
		expect(partSize(1e12)).toBe(1e8);
	});

	it.effect("streams a large object up in parts", () => {
		const sent: { method: string; url: URL; size: number }[] = [];
		const size = PART_SIZE * 2 + 5;
		return Effect.gen(function* () {
			const blob = (yield* Bucket).open("uploads");
			yield* blob.put("big.bin", zeros(size), { size, contentType: "application/x-big" });
			const parts = sent.filter((r) => r.url.searchParams.has("partNumber"));
			expect(parts.map((r) => [r.url.searchParams.get("partNumber"), r.size])).toEqual([
				["1", PART_SIZE],
				["2", PART_SIZE],
				["3", 5],
			]);
			expect(sent[0]!.url.searchParams.has("uploads")).toBe(true);
			expect(sent.at(-1)!.url.searchParams.get("uploadId")).toBe("up-1");
			expect(sent.at(-1)!.method).toBe("POST");
		}).pipe(Effect.provide(s3(sent)));
	});

	it.live("aborts the upload when a part fails", () => {
		const sent: { method: string; url: URL; size: number }[] = [];
		const size = PART_SIZE * 2;
		return Effect.gen(function* () {
			const blob = (yield* Bucket).open("uploads");
			const error = yield* Effect.flip(blob.put("big.bin", zeros(size), { size }));
			expect(error).toMatchObject({ _tag: "BlobError", operation: "put", key: "big.bin" });
			expect(sent.at(-1)!.method).toBe("DELETE");
			expect(sent.at(-1)!.url.searchParams.get("uploadId")).toBe("up-1");
		}).pipe(Effect.provide(s3(sent, 2)));
	});
});
