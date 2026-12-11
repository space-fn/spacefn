import { mkdirSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Option, Stream } from "effect";
import { Bucket } from "spacefn";

import { bucketLayer } from "../../src/bun/blob.ts";
import { dir } from "./helpers.ts";

const Files = Bucket.make("files");
/** `Files` on disk, at `<dir>/<place>/files`. */
const at = (place: string) => Files.layer.pipe(Layer.provide(bucketLayer(join(dir, place))));

describe("bucket on disk", () => {
	it.live("stores files with their content type", () =>
		Effect.gen(function* () {
			const blob = yield* Files;
			yield* blob.put("avatars/ada.png", new Uint8Array([1, 2, 3]), { contentType: "image/png" });
			yield* blob.put("notes/../escape", "text");
			const object = Option.getOrThrow(yield* blob.get("avatars/ada.png"));
			expect([...object.body]).toEqual([1, 2, 3]);
			expect(object.contentType).toBe("image/png");
			expect(yield* blob.list({ prefix: "avatars/" })).toEqual(["avatars/ada.png"]);
			expect(yield* blob.list()).toEqual(["avatars/ada.png", "notes/../escape"]);
			yield* blob.delete("avatars/ada.png");
			expect(yield* blob.get("avatars/ada.png")).toEqual(Option.none());
		}).pipe(Effect.provide(at("blob"))),
	);

	it.live("streams an object in and out, and keeps the old one when a stream fails", () =>
		Effect.gen(function* () {
			const blob = yield* Files;
			const big = new Uint8Array(200_000).map((_, i) => i % 251);
			const chunks = Stream.fromIterable([big.subarray(0, 70_000), big.subarray(70_000)]);
			yield* Files.put("big.bin", chunks, {
				size: big.byteLength,
				contentType: "application/x-big",
			});
			const opened = Option.getOrThrow(yield* blob.open("big.bin"));
			expect(opened).toMatchObject({ size: 200_000, contentType: "application/x-big" });
			const read = yield* Stream.runCollect(opened.stream);
			const joined = Buffer.concat(read);
			expect(joined.equals(Buffer.from(big))).toBe(true);
			expect(Option.getOrThrow(yield* blob.get("big.bin")).size).toBe(200_000);

			const short = yield* Effect.flip(Files.put("big.bin", chunks, { size: 300_000 }));
			expect(short).toMatchObject({ _tag: "BlobError", operation: "put" });
			expect(Option.getOrThrow(yield* blob.get("big.bin")).size).toBe(200_000);
			expect(readdirSync(join(dir, "blob-stream", "files"))).toHaveLength(1);
			expect(yield* blob.open("missing")).toEqual(Option.none());
		}).pipe(Effect.provide(at("blob-stream"))),
	);

	it.live("stores a key longer than a file name, and replaces an object whole", () =>
		Effect.gen(function* () {
			const blob = yield* Files;
			const long = `uploads/${"é".repeat(120)}.txt`;
			yield* blob.put(long, "one", { contentType: "text/plain" });
			yield* blob.put(long, "two\nlines", { contentType: "text/markdown" });
			const object = Option.getOrThrow(yield* blob.get(long));
			expect(new TextDecoder().decode(object.body)).toBe("two\nlines");
			expect(object.contentType).toBe("text/markdown");
			expect(yield* blob.list({ prefix: "uploads/" })).toEqual([long]);
			// One file per object, and nothing left of the writes.
			expect(readdirSync(join(dir, "blob-long", "files"))).toHaveLength(1);
			yield* blob.delete(long);
			expect(readdirSync(join(dir, "blob-long", "files"))).toEqual([]);
		}).pipe(Effect.provide(at("blob-long"))),
	);

	it.live("reads objects stored as two files, and removes what a dead write left", () =>
		Effect.gen(function* () {
			const root = join(dir, "blob-old", "files");
			mkdirSync(root, { recursive: true });
			writeFileSync(join(root, "old.txt.blob"), "old");
			writeFileSync(
				join(root, "old.txt.json"),
				JSON.stringify({ contentType: "text/plain", uploadedAt: 5 }),
			);
			writeFileSync(join(root, "dead.123.tmp"), "half");
			utimesSync(join(root, "dead.123.tmp"), 0, 0);
			const blob = yield* Files;
			const old = Option.getOrThrow(yield* blob.get("old.txt"));
			expect([new TextDecoder().decode(old.body), old.contentType]).toEqual(["old", "text/plain"]);
			const opened = Option.getOrThrow(yield* blob.open("old.txt"));
			expect(Buffer.concat(yield* Stream.runCollect(opened.stream)).toString()).toBe("old");
			expect(yield* blob.list()).toEqual(["old.txt"]);
			yield* blob.put("old.txt", "new");
			expect(new TextDecoder().decode(Option.getOrThrow(yield* blob.get("old.txt")).body)).toBe(
				"new",
			);
			expect(readdirSync(root)).toEqual(["old.txt.obj"]);
		}).pipe(Effect.provide(at("blob-old"))),
	);
});
