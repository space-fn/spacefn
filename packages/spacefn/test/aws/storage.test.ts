import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Bucket } from "spacefn";

import { bucketLayer, clients } from "../../src/aws/storage.ts";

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
});
