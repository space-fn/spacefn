import { afterEach, describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Redacted } from "effect";
import { HttpRouter, HttpServer } from "effect/http";

import { httpLayer } from "../src/http/app.ts";
import { memoryBlob, type BlobShape } from "../src/services/blob.ts";
import { Bucket } from "../src/services/bucket.ts";
import { Crypt } from "../src/services/crypt.ts";

const Uploads = Bucket.make("uploads");
const Private = Bucket.make("private");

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

/** An App that uses `Uploads`, on `capability`, signing with `key`. */
const serve = (key: Layer.Layer<any>, capability: Layer.Layer<Bucket> = memoryBuckets()) => {
	const services = Layer.mergeAll(Uploads.layer, Private.layer, key).pipe(
		Layer.provideMerge(capability),
	);
	const handler = HttpRouter.toWebHandler(
		httpLayer(
			{ routes: [], middleware: [], resources: [Uploads] },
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
