/**
 * `GET /_space/blob/:bucket/*`: the objects behind `Bucket.signedUrl`. Only
 * the buckets the App uses are served, and only with a signature `APP_KEY`
 * made that hasn't expired. `PUT` on the same path takes the uploads
 * `presignUpload` signs, for buckets made with `directUploads` whose store
 * can't take them itself (disk on Node).
 */
import { Effect, Option } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { INFRA, type Resource } from "../resource.ts";
import { BLOB_PATH, parseBlobPath, verifyBlob } from "../services/blob-url.ts";
import { download } from "../services/blob.ts";
import { Bucket, type BucketInfo } from "../services/bucket.ts";

/** How long the S3 link a redirect points at works, at most. */
const REDIRECT_SECONDS = 300;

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

/** Answers a signed GET for `buckets`, the names of the buckets the App uses. */
export const serveBlob = (buckets: ReadonlySet<string>) =>
	Effect.gen(function* () {
		const request = yield* HttpServerRequest.HttpServerRequest;
		const url = new URL(request.url, "http://app");
		const target = parseBlobPath(url.pathname);
		if (!target || !buckets.has(target.bucket)) return notFound;
		const left = yield* verifyBlob(
			target.bucket,
			target.key,
			{ exp: url.searchParams.get("exp"), sig: url.searchParams.get("sig") },
			{ method: "GET" },
		);
		if (left === undefined) return forbidden;
		const capability = yield* Effect.serviceOption(Bucket);
		if (Option.isNone(capability)) return notFound;
		const blob = capability.value.open(target.bucket);
		if (blob.presignGet) {
			const location = yield* blob.presignGet(target.key, Math.min(left, REDIRECT_SECONDS));
			return HttpServerResponse.redirect(location, {
				status: 302,
				headers: { "cache-control": "no-store" },
			});
		}
		const object = yield* blob.open(target.key);
		if (Option.isNone(object)) return notFound;
		return HttpServerResponse.setHeader(
			download(object.value, { inline: url.searchParams.get("inline") === "1" }),
			"cache-control",
			`private, max-age=${left}`,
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
