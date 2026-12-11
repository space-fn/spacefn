/**
 * Bun's Bucket end to end, run under `bun` by `test/bun/bucket.test.ts`: on
 * the file system, or on S3 when `AWS_BUCKET` is set. Each check prints
 * `ok <name>`; the first failure throws.
 */
import { deepEqual, equal, match, ok } from "node:assert/strict";

import { Effect, Layer, Option, Redacted, Stream } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import sharp from "sharp";

import { bucketLayer, bucketS3 } from "../../../src/bun/blob.ts";
import * as Attachment from "../../../src/db/model/attachment-ns.ts";
import { attachmentConfig, register } from "../../../src/db/model/attachment.ts";
import { httpLayer } from "../../../src/http/app.ts";
import { Bucket } from "../../../src/services/bucket.ts";
import { Crypt } from "../../../src/services/crypt.ts";
import { sharpImages } from "../../../src/services/images-sharp.ts";

const onS3 = process.env.AWS_BUCKET !== undefined;
const run = `run-${Date.now()}/`;

const Uploads = Bucket.make("uploads");
const Media = Bucket.make("media", { directUploads: true });
const photo = Attachment.field(Uploads, {
	types: ["image/png"],
	maxBytes: 1_000_000,
	variants: { thumb: { width: 8, height: 8 } },
});
register(`${run}photos/`, attachmentConfig(photo)!);

const services = Layer.mergeAll(
	Uploads.layer,
	Media.layer,
	sharpImages,
	Layer.succeed(Crypt.Key, Redacted.make(Crypt.generateKey())),
	Layer.succeed(Crypt.PreviousKeys, undefined),
).pipe(Layer.provideMerge(bucketLayer()));
const handler = HttpRouter.toWebHandler(
	httpLayer(
		{ routes: [], middleware: [], resources: [Uploads, Media] },
		services as Layer.Layer<any>,
	).pipe(Layer.provide(HttpServer.layerServices)),
	{ disableLogger: true },
);
const app = (path: string, init?: RequestInit) =>
	handler.handler(new Request(`http://app.test${path}`, init));
const runIn = <A, E>(effect: Effect.Effect<A, E, any>) =>
	Effect.runPromise(Effect.provide(effect, services) as Effect.Effect<A, E>);
/** Follows the App's answer to the store when it redirects there, as a browser would. */
const follow = async (response: Response) => {
	if (response.status !== 302) return response;
	ok(onS3, "only S3 redirects");
	return fetch(response.headers.get("location")!);
};
const check = async (name: string, body: () => Promise<void>) => {
	await body();
	console.log(`ok ${name}`);
};
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

await check("upload", async () => {
	await runIn(Uploads.put(`${run}a.txt`, "hello", { contentType: "text/plain" }));
	const object = Option.getOrThrow(await runIn(Uploads.get(`${run}a.txt`)));
	equal(text(object.body), "hello");
	match(object.contentType!, /^text\/plain/);
	ok(Math.abs(object.uploadedAt.getTime() - Date.now()) < 60_000);
	// Buckets share AWS_BUCKET on S3, each under its own prefix.
	deepEqual(await runIn(Uploads.list({ prefix: run })), [`${run}a.txt`]);
	deepEqual(await runIn(Media.list({ prefix: run })), []);
	await runIn(Uploads.delete(`${run}a.txt`));
	deepEqual(await runIn(Uploads.get(`${run}a.txt`)), Option.none());
});

await check("stream upload", async () => {
	const big = new Uint8Array(6 * 1024 * 1024 + 7).map((_, i) => i % 251);
	const chunks = Stream.fromIterable([big.subarray(0, 4_000_000), big.subarray(4_000_000)]);
	await runIn(Uploads.put(`${run}big.bin`, chunks, { size: big.byteLength }));
	const opened = Option.getOrThrow(await runIn(Uploads.open(`${run}big.bin`)));
	equal(opened.size, big.byteLength);
	const read = Buffer.concat(await runIn(Stream.runCollect(opened.stream)));
	ok(read.equals(Buffer.from(big)));
	// A stream short of its size fails, and the object stays as it was.
	const short = await runIn(
		Effect.flip(Uploads.put(`${run}big.bin`, chunks, { size: big.byteLength + 1 })),
	);
	equal(short._tag, "BlobError");
	equal(Option.getOrThrow(await runIn(Uploads.get(`${run}big.bin`))).size, big.byteLength);
	deepEqual(await runIn(Uploads.list({ prefix: `${run}big`, limit: 1 })), [`${run}big.bin`]);
});

await check("html refused", async () => {
	const refused = await runIn(Effect.flip(Uploads.put(`${run}page.html`, "<p>")));
	match(String(refused.cause), /can't end in \.html/);
	if (onS3) {
		const presign = await runIn(
			Effect.flip(Media.presignUpload(`${run}page.HTM`, { contentType: "text/html", size: 3 })),
		);
		match(String(presign.cause), /can't end in \.html/);
	}
});

await check("signed URL", async () => {
	await runIn(Uploads.put(`${run}doc.txt`, "secret", { contentType: "text/plain" }));
	const url = await runIn(Uploads.signedUrl(`${run}doc.txt`, { expiresIn: "5 minutes" }));
	const response = await app(url);
	equal(response.status, onS3 ? 302 : 200);
	const served = await follow(response);
	equal(served.status, 200);
	equal(await served.text(), "secret");
	equal((await app(url.replace(/sig=[^&]+/, "sig=AAAA"))).status, 403);
});

await check("presign", async () => {
	const key = `${run}clips/1.txt`;
	const upload = await runIn(Media.presignUpload(key, { contentType: "text/plain", size: 5 }));
	if (onS3) match(upload.url, /X-Amz-SignedHeaders=content-length%3Bcontent-type%3Bhost/);
	else match(upload.url, /^\/_space\/blob\/media\//);
	const put = (headers: Record<string, string>, body: string) =>
		onS3
			? fetch(upload.url, { method: "PUT", headers, body })
			: app(upload.url, { method: "PUT", headers, body });
	equal((await put({ ...upload.headers, "content-length": "6" }, "hello!")).status, 403);
	equal((await put({ ...upload.headers, "content-type": "text/csv" }, "hello")).status, 403);
	equal(await runIn(Media.get(key)).then(Option.isNone), true);
	ok((await put(upload.headers, "hello")).ok);
	equal(text(Option.getOrThrow(await runIn(Media.get(key))).body), "hello");
});

await check("variants", async () => {
	const key = `${run}photos/0123/cat.png`;
	const png = await sharp({
		create: { width: 40, height: 20, channels: 3, background: "#c00" },
	})
		.png()
		.toBuffer();
	await runIn(Uploads.put(key, new Uint8Array(png), { contentType: "image/png" }));
	const url = await runIn(Uploads.signedUrl(`variants/thumb/${key}`, { expiresIn: "5 minutes" }));
	const served = await follow(await app(url));
	equal(served.status, 200);
	equal(served.headers.get("content-type"), "image/png");
	const size = await sharp(Buffer.from(await served.arrayBuffer())).metadata();
	deepEqual([size.width, size.height], [8, 8]);
	// Kept in the Bucket, so the next request doesn't make it again.
	deepEqual(await runIn(Uploads.list({ prefix: `variants/thumb/${key}` })), [
		`variants/thumb/${key}`,
	]);
});

await check("native client", async () => {
	const s3 = await runIn(bucketS3(Uploads));
	equal(Option.isSome(s3), onS3);
	if (Option.isSome(s3)) {
		equal(s3.value.prefix, "uploads/");
		ok(await s3.value.client.file(`uploads/${run}big.bin`).exists());
	}
});

for (const key of await runIn(Uploads.list({ prefix: run }))) await runIn(Uploads.delete(key));
for (const key of await runIn(Uploads.list({ prefix: `variants/thumb/${run}` })))
	await runIn(Uploads.delete(key));
for (const key of await runIn(Media.list({ prefix: run }))) await runIn(Media.delete(key));
await handler.dispose();
console.log("done");
