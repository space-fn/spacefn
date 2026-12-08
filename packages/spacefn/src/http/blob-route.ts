/**
 * `GET /_space/blob/:bucket/*`: the objects behind `Bucket.signedUrl`. Only
 * the buckets the App uses are served, and only with a signature `APP_KEY`
 * made that hasn't expired, unless the key belongs to an Attachment field
 * with `visibility: "public"`. `PUT` on the same path takes the uploads
 * `presignUpload` signs, for buckets made with `directUploads` whose store
 * can't take them itself (disk on Node).
 */
import { Effect, Option } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { findAttachment } from "../db/model/attachment.ts";
import { INFRA, type Resource } from "../resource.ts";
import { BLOB_PATH, parseBlobPath, verifyBlob } from "../services/blob-url.ts";
import { download, type BlobShape } from "../services/blob.ts";
import { Bucket, type BucketInfo } from "../services/bucket.ts";
import { Images, RESIZABLE, type ImageTransform } from "../services/images.ts";

/** How long the S3 link a redirect points at works, at most. */
const REDIRECT_SECONDS = 300;

/** How long the S3 link a public Attachment's redirect points at works, and the redirect is cached. */
const PUBLIC_REDIRECT_SECONDS = 3600;

/** A public Attachment's key never names other bytes, so it is cached for a year. */
const PUBLIC_CACHE = "public, max-age=31536000, immutable";

const notFound = HttpServerResponse.text("Not found", { status: 404 });
const forbidden = HttpServerResponse.text("This link has expired or isn't valid", {
	status: 403,
	headers: { "cache-control": "no-store" },
});

/** The bucket names among `resources`. */
export const bucketNames = (resources: readonly Resource[]): ReadonlySet<string> =>
	new Set(resources.filter((r) => r[INFRA].kind === "bucket").map((r) => r[INFRA].name));

/** The names of the buckets among `resources` made with `directUploads`. */
export const uploadBucketNames = (resources: readonly Resource[]): ReadonlySet<string> =>
	new Set(
		resources
			.map((r) => r[INFRA])
			.filter(
				(info): info is BucketInfo => info.kind === "bucket" && (info as BucketInfo).directUploads,
			)
			.map((info) => info.name),
	);

/**
 * Stores a signed PUT's body for `buckets`, when its `content-type` and
 * `content-length` are the ones signed. The body streams to the store.
 */
export const receiveBlob = (buckets: ReadonlySet<string>) =>
	Effect.gen(function* () {
		const request = yield* HttpServerRequest.HttpServerRequest;
		const url = new URL(request.url, "http://app");
		const target = parseBlobPath(url.pathname);
		if (!target || !buckets.has(target.bucket)) return notFound;
		const contentType = request.headers["content-type"] ?? "";
		const length = request.headers["content-length"] ?? "";
		if (!/^\d{1,15}$/.test(length)) return forbidden;
		const size = Number(length);
		const left = yield* verifyBlob(
			target.bucket,
			target.key,
			{ exp: url.searchParams.get("exp"), sig: url.searchParams.get("sig") },
			{ method: "PUT", contentType, size },
		);
		if (left === undefined) return forbidden;
		const capability = yield* Effect.serviceOption(Bucket);
		if (Option.isNone(capability)) return notFound;
		yield* capability.value
			.open(target.bucket)
			.put(target.key, request.stream, { size, contentType });
		return HttpServerResponse.empty({ status: 204 });
	});

/**
 * Makes Variant `key` of `original` when it isn't kept yet, and keeps it.
 * `"original"` when the Platform can't make it here, so the original is
 * served; `"missing"` when there is no original, or it isn't an image.
 */
const makeVariant = (blob: BlobShape, original: string, key: string, transform: ImageTransform) =>
	Effect.gen(function* () {
		// Listed rather than opened, so the store needn't send the bytes.
		const [first] = yield* blob.list({ prefix: key, limit: 1 });
		if (first === key) return "kept" as const;
		const source = yield* blob.get(original);
		const contentType = Option.isSome(source) ? (source.value.contentType ?? "") : "";
		if (Option.isNone(source) || !RESIZABLE.has(contentType)) return "missing" as const;
		const images = yield* Effect.serviceOption(Images);
		if (Option.isNone(images))
			return yield* Effect.die(
				new Error("Image Variants need the Images capability: this Platform has none"),
			);
		const made = yield* images.value.resize({ bytes: source.value.body, contentType }, transform);
		if (Option.isNone(made)) return "original" as const;
		yield* blob.put(key, made.value.bytes, { contentType: made.value.contentType });
		return "kept" as const;
	});

/**
 * Answers a GET for `buckets`, the names of the buckets the App uses: signed,
 * or for a public Attachment unsigned and cached for long.
 */
export const serveBlob = (buckets: ReadonlySet<string>) =>
	Effect.gen(function* () {
		const request = yield* HttpServerRequest.HttpServerRequest;
		const url = new URL(request.url, "http://app");
		const target = parseBlobPath(url.pathname);
		if (!target || !buckets.has(target.bucket)) return notFound;
		const attachment = findAttachment(target.bucket, target.key);
		if (attachment?.variant !== undefined && !(attachment.variant in attachment.config.variants))
			return notFound;
		const isPublic = attachment?.config.visibility === "public";
		const left = isPublic
			? PUBLIC_REDIRECT_SECONDS
			: yield* verifyBlob(
					target.bucket,
					target.key,
					{ exp: url.searchParams.get("exp"), sig: url.searchParams.get("sig") },
					{ method: "GET" },
				);
		if (left === undefined) return forbidden;
		const capability = yield* Effect.serviceOption(Bucket);
		if (Option.isNone(capability)) return notFound;
		const blob = capability.value.open(target.bucket);
		let key = target.key;
		// The original, served for a Variant the Platform can't make here: never cached.
		let standIn = false;
		if (attachment?.variant !== undefined) {
			const made = yield* makeVariant(
				blob,
				attachment.original,
				target.key,
				attachment.config.variants[attachment.variant]!,
			);
			if (made === "missing") return notFound;
			if (made === "original") [key, standIn] = [attachment.original, true];
		}
		if (blob.presignGet) {
			const seconds = isPublic ? left : Math.min(left, REDIRECT_SECONDS);
			const location = yield* blob.presignGet(key, seconds);
			const cached = isPublic && !standIn;
			return HttpServerResponse.redirect(location, {
				status: 302,
				// A minute short of the link's end, so a cached redirect never points at a dead one.
				headers: { "cache-control": cached ? `public, max-age=${seconds - 60}` : "no-store" },
			});
		}
		const object = yield* blob.open(key);
		if (Option.isNone(object)) return notFound;
		const inline = isPublic || url.searchParams.get("inline") === "1";
		return HttpServerResponse.setHeader(
			download(object.value, { inline }),
			"cache-control",
			standIn ? "no-store" : isPublic ? PUBLIC_CACHE : `private, max-age=${left}`,
		);
	});

/** Adds the blob routes to the router, when the App uses a bucket. */
export const blobRoute = (resources: readonly Resource[]) =>
	Effect.gen(function* () {
		const buckets = bucketNames(resources);
		if (buckets.size === 0) return;
		const router = yield* HttpRouter.HttpRouter;
		yield* router.add("GET", `${BLOB_PATH}/:bucket/*`, serveBlob(buckets));
		const uploads = uploadBucketNames(resources);
		if (uploads.size > 0) yield* router.add("PUT", `${BLOB_PATH}/:bucket/*`, receiveBlob(uploads));
	});
