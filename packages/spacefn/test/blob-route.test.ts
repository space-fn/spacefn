import { afterEach, describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Option, Redacted } from "effect";
import { HttpRouter, HttpServer } from "effect/http";

import * as Attachment from "../src/db/model/attachment-ns.ts";
import { attachmentConfig, register } from "../src/db/model/attachment.ts";
import { httpLayer } from "../src/http/app.ts";
import { INFRA } from "../src/resource.ts";
import { memoryBlob, type BlobShape } from "../src/services/blob.ts";
import { Bucket } from "../src/services/bucket.ts";
import { Crypt } from "../src/services/crypt.ts";
import { Images, type ImageTransform } from "../src/services/images.ts";

const Uploads = Bucket.make("uploads");
const Private = Bucket.make("private");
const Media = Bucket.make("media", { directUploads: true });

const keys = (current: string, previous?: string) =>
	Layer.mergeAll(
		Layer.succeed(Crypt.Key, Redacted.make(current)),
		Layer.succeed(Crypt.PreviousKeys, previous === undefined ? undefined : Redacted.make(previous)),
	);

let dispose: (() => Promise<void>) | undefined;
afterEach(() => dispose?.());

/** A Bucket capability whose stores outlive each layer build. */
const memoryBuckets = (): Layer.Layer<Bucket> => {
	const stores = new Map<string, BlobShape>();
	return Layer.succeed(Bucket, {
		open: (name) => stores.get(name) ?? stores.set(name, memoryBlob()).get(name)!,
	});
};

/** An App that uses `Uploads` and `Media`, on `capability`, signing with `key`. */
const serve = (key: Layer.Layer<any>, capability: Layer.Layer<Bucket> = memoryBuckets()) => {
	const services = Layer.mergeAll(Uploads.layer, Private.layer, Media.layer, key).pipe(
		Layer.provideMerge(capability),
	);
	const handler = HttpRouter.toWebHandler(
		httpLayer(
			{ routes: [], middleware: [], resources: [Uploads, Media] },
			services as Layer.Layer<any>,
		).pipe(Layer.provide(HttpServer.layerServices)),
		{ disableLogger: true },
	);
	dispose = handler.dispose;
	const run = <A, E>(effect: Effect.Effect<A, E, any>) =>
		Effect.runPromise(Effect.provide(effect, services) as Effect.Effect<A, E>);
	return {
		run,
		fetch: (path: string, init?: RequestInit) =>
			handler.handler(new Request(`http://app.test${path}`, init)),
	};
};

describe("Bucket.signedUrl", () => {
	it("serves the object until the link expires", async () => {
		const app = serve(keys(Crypt.generateKey()));
		await app.run(Uploads.put("avatars/42.png", "png!", { contentType: "image/png" }));
		const url = await app.run(Uploads.signedUrl("avatars/42.png", { expiresIn: "5 minutes" }));
		expect(url).toMatch(/^\/_space\/blob\/uploads\/avatars%2F42\.png\?exp=\d+&sig=[\w-]+$/);

		const response = await app.fetch(url);
		expect(response.status).toBe(200);
		expect(response.headers.get("content-length")).toBe("4");
		expect(await response.text()).toBe("png!");
		expect(response.headers.get("content-disposition")).toMatch(/^attachment; filename="42.png"/);
		expect(response.headers.get("cache-control")).toMatch(/^private, max-age=(29\d|300)$/);

		const inline = await app.run(
			Uploads.signedUrl("avatars/42.png", { expiresIn: "5 minutes", inline: true }),
		);
		const shown = await app.fetch(inline);
		expect(shown.headers.get("content-disposition")).toMatch(/^inline/);
	});

	it("refuses an expired, altered or foreign link", async () => {
		const app = serve(keys(Crypt.generateKey()));
		await app.run(Uploads.put("a.txt", "a"));
		await app.run(Uploads.put("b.txt", "b"));
		const url = await app.run(Uploads.signedUrl("a.txt", { expiresIn: "5 minutes" }));

		expect((await app.fetch(url.replace("a.txt", "b.txt"))).status).toBe(403);
		expect((await app.fetch(url.replace(/exp=\d+/, "exp=9999999999"))).status).toBe(403);
		expect((await app.fetch(url.replace(/&sig=.*/, ""))).status).toBe(403);
		const expired = await app.run(Uploads.signedUrl("a.txt", { expiresIn: "-1 second" }));
		expect((await app.fetch(expired)).status).toBe(403);

		const other = serve(keys(Crypt.generateKey()));
		expect((await other.fetch(url)).status).toBe(403);
	});

	it("still accepts links signed with a previous key", async () => {
		const old = Crypt.generateKey();
		const store = memoryBlob();
		const capability = Layer.succeed(Bucket, { open: () => store });
		const before = serve(keys(old), capability);
		await before.run(Uploads.put("a.txt", "a"));
		const url = await before.run(Uploads.signedUrl("a.txt", { expiresIn: "5 minutes" }));
		const after = serve(keys(Crypt.generateKey(), old), capability);
		expect((await after.fetch(url)).status).toBe(200);
	});

	it("serves only the buckets the App uses, and only what exists", async () => {
		const app = serve(keys(Crypt.generateKey()));
		await app.run(Private.put("a.txt", "secret"));
		const url = await app.run(Private.signedUrl("a.txt", { expiresIn: "5 minutes" }));
		expect((await app.fetch(url)).status).toBe(404);
		const missing = await app.run(Uploads.signedUrl("gone.txt", { expiresIn: "5 minutes" }));
		expect((await app.fetch(missing)).status).toBe(404);
	});

	it("redirects to the store's own link when it has one", async () => {
		const blob: BlobShape = {
			...memoryBlob(),
			presignGet: (key, expiresIn) =>
				Effect.succeed(`https://s3.test/${key}?X-Amz-Expires=${expiresIn}`),
		};
		const app = serve(keys(Crypt.generateKey()), Layer.succeed(Bucket, { open: () => blob }));
		const url = await app.run(Uploads.signedUrl("a.txt", { expiresIn: "1 hour" }));
		const response = await app.fetch(url);
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe("https://s3.test/a.txt?X-Amz-Expires=300");
	});
});

describe("a public Attachment", () => {
	const photo = Attachment.field(Uploads, {
		types: ["image/png"],
		maxBytes: 1024,
		visibility: "public",
		variants: { thumb: { width: 8 } },
	});
	register("posts/photo/", attachmentConfig(photo)!);
	const key = "posts/photo/0123/cat.png";

	it("is served without a signature and cached for a year", async () => {
		const app = serve(keys(Crypt.generateKey()));
		await app.run(Uploads.put(key, "png!", { contentType: "image/png" }));
		const response = await app.fetch(`/_space/blob/uploads/${encodeURIComponent(key)}`);
		expect(response.status).toBe(200);
		expect(await response.text()).toBe("png!");
		expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
		expect(response.headers.get("content-disposition")).toMatch(/^inline/);

		// Any other key in the bucket still needs a signature.
		await app.run(Uploads.put("posts/other/0123/cat.png", "png!"));
		const other = await app.fetch(
			`/_space/blob/uploads/${encodeURIComponent("posts/other/0123/cat.png")}`,
		);
		expect(other.status).toBe(403);
	});

	it("names only the Variants its field declares", async () => {
		const app = serve(keys(Crypt.generateKey()));
		const path = (name: string) =>
			`/_space/blob/uploads/${encodeURIComponent(`variants/${name}/${key}`)}`;
		expect((await app.fetch(path("huge"))).status).toBe(404);
	});

	it("redirects to a store link that lasts an hour, and caches the redirect", async () => {
		const blob: BlobShape = {
			...memoryBlob(),
			presignGet: (key, expiresIn) =>
				Effect.succeed(`https://s3.test/${key}?X-Amz-Expires=${expiresIn}`),
		};
		const app = serve(keys(Crypt.generateKey()), Layer.succeed(Bucket, { open: () => blob }));
		const response = await app.fetch(`/_space/blob/uploads/${encodeURIComponent(key)}`);
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe(`https://s3.test/${key}?X-Amz-Expires=3600`);
		expect(response.headers.get("cache-control")).toBe("public, max-age=3540");
	});
});

describe("an Attachment's Variant", () => {
	const photo = Attachment.field(Uploads, {
		types: ["image/png", "application/pdf"],
		maxBytes: 1024,
		variants: { thumb: { width: 8, height: 8 } },
	});
	register("albums/photo/", attachmentConfig(photo)!);
	const key = "albums/photo/0123/cat.png";

	/** Images that answers `made` and records each resize. */
	const images = (made: (bytes: Uint8Array) => Option.Option<Uint8Array>) => {
		const calls: ImageTransform[] = [];
		const layer = Layer.succeed(Images, {
			resize: (image, transform) => {
				calls.push(transform);
				return Effect.succeed(
					Option.map(made(image.bytes), (bytes) => ({ bytes, contentType: image.contentType })),
				);
			},
		});
		return { calls, layer };
	};

	const variantUrl = (app: ReturnType<typeof serve>, of = key) =>
		app.run(Uploads.signedUrl(`variants/thumb/${of}`, { expiresIn: "5 minutes" }));

	it("is made on its first request and kept for the next", async () => {
		const { calls, layer } = images(() => Option.some(new TextEncoder().encode("small")));
		const app = serve(Layer.merge(keys(Crypt.generateKey()), layer));
		await app.run(Uploads.put(key, "png!", { contentType: "image/png" }));

		const first = await app.fetch(await variantUrl(app));
		expect(first.status).toBe(200);
		expect(await first.text()).toBe("small");
		expect(first.headers.get("content-type")).toBe("image/png");
		expect(calls).toEqual([{ width: 8, height: 8 }]);
		const kept = Option.getOrThrow(await app.run(Uploads.get(`variants/thumb/${key}`)));
		expect(new TextDecoder().decode(kept.body)).toBe("small");

		const again = await app.fetch(await variantUrl(app));
		expect(await again.text()).toBe("small");
		expect(calls).toHaveLength(1);
	});

	it("is not found for an original that isn't an image, or isn't there", async () => {
		const { calls, layer } = images(() => Option.some(new Uint8Array()));
		const app = serve(Layer.merge(keys(Crypt.generateKey()), layer));
		const pdf = "albums/photo/0123/doc.pdf";
		await app.run(Uploads.put(pdf, "%PDF", { contentType: "application/pdf" }));
		expect((await app.fetch(await variantUrl(app, pdf))).status).toBe(404);
		expect((await app.fetch(await variantUrl(app, "albums/photo/0123/gone.png"))).status).toBe(404);
		expect(calls).toEqual([]);
	});

	it("serves the original, uncached and not kept, when Images can't make it here", async () => {
		const { layer } = images(() => Option.none());
		const app = serve(Layer.merge(keys(Crypt.generateKey()), layer));
		await app.run(Uploads.put(key, "png!", { contentType: "image/png" }));
		const response = await app.fetch(await variantUrl(app));
		expect(response.status).toBe(200);
		expect(await response.text()).toBe("png!");
		expect(response.headers.get("cache-control")).toBe("no-store");
		expect(await app.run(Uploads.get(`variants/thumb/${key}`))).toEqual(Option.none());
	});
});

describe("Bucket.presignUpload", () => {
	it("is there only on a bucket made with directUploads", () => {
		// @ts-expect-error Uploads takes no direct uploads.
		expect(Uploads.presignUpload).toBeUndefined();
		expect(Uploads[INFRA].directUploads).toBe(false);
		expect(Media[INFRA].directUploads).toBe(true);
	});

	it("takes a PUT of the signed type and size, and refuses any other", async () => {
		const app = serve(keys(Crypt.generateKey()));
		const upload = await app.run(
			Media.presignUpload("clips/1.txt", { contentType: "text/plain", size: 5 }),
		);
		expect(upload.url).toMatch(/^\/_space\/blob\/media\/clips%2F1\.txt\?exp=\d+&sig=[\w-]+$/);
		expect(upload.headers).toEqual({ "content-type": "text/plain", "content-length": "5" });

		const put = (headers: Record<string, string>, body: string, url = upload.url) =>
			app.fetch(url, { method: "PUT", headers, body });
		expect((await put({ ...upload.headers, "content-type": "text/html" }, "hello")).status).toBe(
			403,
		);
		expect((await put({ ...upload.headers, "content-length": "6" }, "hello!")).status).toBe(403);
		expect((await put({ "content-type": "text/plain" }, "hello")).status).toBe(403);
		expect(await app.run(Media.get("clips/1.txt"))).toEqual(Option.none());

		expect((await put(upload.headers, "hello")).status).toBe(204);
		const stored = Option.getOrThrow(await app.run(Media.get("clips/1.txt")));
		expect(new TextDecoder().decode(stored.body)).toBe("hello");
		expect(stored.contentType).toBe("text/plain");

		// Not a bucket that takes uploads, and not another key.
		const elsewhere = upload.url.replace("/media/", "/uploads/");
		expect((await put(upload.headers, "hello", elsewhere)).status).toBe(404);
		const other = upload.url.replace("clips%2F1", "clips%2F2");
		expect((await put(upload.headers, "hello", other)).status).toBe(403);
	});

	it("asks the store for its own URL when it has one, and checks the size", async () => {
		const blob: BlobShape = {
			...memoryBlob(),
			presignPut: (key, { contentType, size, expiresIn }) =>
				Effect.succeed({
					url: `https://s3.test/${key}?X-Amz-Expires=${expiresIn}`,
					headers: { "content-type": contentType, "content-length": String(size) },
				}),
		};
		const app = serve(keys(Crypt.generateKey()), Layer.succeed(Bucket, { open: () => blob }));
		const upload = await app.run(
			Media.presignUpload("a.png", { contentType: "image/png", size: 3, expiresIn: "1 hour" }),
		);
		expect(upload.url).toBe("https://s3.test/a.png?X-Amz-Expires=3600");
		const bad = await app.run(
			Effect.flip(Media.presignUpload("a.png", { contentType: "image/png", size: 1.5 })),
		);
		expect(bad).toMatchObject({ _tag: "BlobError", operation: "put" });
	});
});
