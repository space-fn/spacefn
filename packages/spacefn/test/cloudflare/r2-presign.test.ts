import * as Credentials from "@distilled.cloud/aws/Credentials";
import * as Endpoint from "@distilled.cloud/aws/Endpoint";
import * as Presign from "@distilled.cloud/aws/Presign";
import * as Region from "@distilled.cloud/aws/Region";
import * as S3 from "@distilled.cloud/aws/s3";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Redacted } from "effect";
import { TestClock } from "effect/testing";

import { presignR2Put } from "../../src/cloudflare/r2-presign.ts";
import { bucketLayer } from "../../src/cloudflare/storage.ts";
import { Bucket } from "../../src/services/bucket.ts";

const credentials = {
	endpoint: "https://acc.r2.cloudflarestorage.com",
	bucketName: "bucket-media",
	accessKeyId: "AKID",
	secretAccessKey: "SECRET",
};

describe("presignR2Put", () => {
	it.effect("signs the same PUT as an AWS SDK, type and size included", () =>
		Effect.gen(function* () {
			const key = "clips/a b(1)!.png";
			const theirs = yield* Presign.presignRequest(
				S3.putObject,
				{ Bucket: credentials.bucketName, Key: key, ContentType: "image/png", ContentLength: 12 },
				{ expiresIn: 600 },
			).pipe(
				Effect.provide(
					Layer.mergeAll(
						Credentials.fromCredentials(
							{
								accessKeyId: Redacted.make(credentials.accessKeyId),
								secretAccessKey: Redacted.make(credentials.secretAccessKey),
							},
							"auto",
						),
						Region.of("auto"),
						Endpoint.of(credentials.endpoint),
					),
				),
			);
			// The SDK signs at the wall clock's time: sign ours at the same second.
			const [, y, mo, d, h, mi, se] = new URL(theirs.url).searchParams
				.get("X-Amz-Date")!
				.match(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/)!
				.map(Number);
			yield* TestClock.setTime(Date.UTC(y!, mo! - 1, d, h, mi, se));
			const ours = yield* presignR2Put(credentials, key, {
				contentType: "image/png",
				size: 12,
				expiresIn: 600,
			});
			const params = (url: string) => {
				const parsed = new URL(url);
				return [parsed.origin + parsed.pathname, Object.fromEntries(parsed.searchParams)];
			};
			expect(params(ours.url)).toEqual(params(theirs.url));
			expect(ours.headers).toEqual({ "content-type": "image/png", "content-length": "12" });
		}),
	);
});

describe("bucketLayer", () => {
	it.effect("signs uploads only for a bucket the deploy gave an S3 token", () =>
		Effect.gen(function* () {
			const env = {
				BUCKET_MEDIA: {},
				BUCKET_MEDIA_S3: JSON.stringify(credentials),
				BUCKET_DOCS: {},
			};
			const buckets = yield* Effect.provide(Bucket.use(Effect.succeed), bucketLayer(env));
			expect(buckets.open("docs").presignPut).toBeUndefined();
			const upload = yield* buckets.open("media").presignPut!("a.png", {
				contentType: "image/png",
				size: 3,
				expiresIn: 60,
			});
			expect(upload.url).toMatch(
				/^https:\/\/acc\.r2\.cloudflarestorage\.com\/bucket-media\/a\.png\?X-Amz-Algorithm=/,
			);
			const dev = yield* presignR2Put(
				{ ...credentials, endpoint: "http://localhost:1337/cdn-cgi/local/r2/s3" },
				"a.png",
				{ contentType: "image/png", size: 3, expiresIn: 60 },
			);
			expect(dev.url).toMatch(
				/^http:\/\/localhost:1337\/cdn-cgi\/local\/r2\/s3\/bucket-media\/a\.png\?/,
			);
			const broken = bucketLayer({ BUCKET_MEDIA: {}, BUCKET_MEDIA_S3: "{" });
			const error = yield* Effect.flip(
				Effect.flatMap(Effect.provide(Bucket.use(Effect.succeed), broken), (b) =>
					b.open("media").presignPut!("a.png", {
						contentType: "image/png",
						size: 3,
						expiresIn: 60,
					}),
				),
			);
			expect(error).toMatchObject({ _tag: "BlobError", operation: "put" });
		}),
	);
});
