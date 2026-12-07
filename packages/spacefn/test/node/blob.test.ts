import { mkdirSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { Blob } from "spacefn";

import { blobLayer } from "../../src/node/blob.ts";
import { dir } from "./helpers.ts";

describe("blob", () => {
	it.live("Blob stores files with their content type", () =>
		Effect.gen(function* () {
			const blob = yield* Blob;
			yield* blob.put("avatars/ada.png", new Uint8Array([1, 2, 3]), { contentType: "image/png" });
			yield* blob.put("notes/../escape", "text");
			const object = Option.getOrThrow(yield* blob.get("avatars/ada.png"));
			expect([...object.body]).toEqual([1, 2, 3]);
			expect(object.contentType).toBe("image/png");
			expect(yield* blob.list({ prefix: "avatars/" })).toEqual(["avatars/ada.png"]);
			expect(yield* blob.list()).toEqual(["avatars/ada.png", "notes/../escape"]);
			yield* blob.delete("avatars/ada.png");
			expect(yield* blob.get("avatars/ada.png")).toEqual(Option.none());
		}).pipe(Effect.provide(blobLayer(join(dir, "blob")))),
	);

	it.live("stores a key longer than a file name, and replaces an object whole", () =>
		Effect.gen(function* () {
			const blob = yield* Blob;
			const long = `uploads/${"é".repeat(120)}.txt`;
			yield* blob.put(long, "one", { contentType: "text/plain" });
			yield* blob.put(long, "two\nlines", { contentType: "text/markdown" });
			const object = Option.getOrThrow(yield* blob.get(long));
			expect(new TextDecoder().decode(object.body)).toBe("two\nlines");
			expect(object.contentType).toBe("text/markdown");
			expect(yield* blob.list({ prefix: "uploads/" })).toEqual([long]);
			// One file per object, and nothing left of the writes.
			expect(readdirSync(join(dir, "blob-long"))).toHaveLength(1);
			yield* blob.delete(long);
			expect(readdirSync(join(dir, "blob-long"))).toEqual([]);
		}).pipe(Effect.provide(blobLayer(join(dir, "blob-long")))),
	);

	it.live("reads objects stored as two files, and removes what a dead write left", () =>
		Effect.gen(function* () {
			const root = join(dir, "blob-old");
			mkdirSync(root);
			writeFileSync(join(root, "old.txt.blob"), "old");
			writeFileSync(
				join(root, "old.txt.json"),
				JSON.stringify({ contentType: "text/plain", uploadedAt: 5 }),
			);
			writeFileSync(join(root, "dead.123.tmp"), "half");
			utimesSync(join(root, "dead.123.tmp"), 0, 0);
			const blob = yield* Blob;
			const old = Option.getOrThrow(yield* blob.get("old.txt"));
			expect([new TextDecoder().decode(old.body), old.contentType]).toEqual(["old", "text/plain"]);
			expect(yield* blob.list()).toEqual(["old.txt"]);
			yield* blob.put("old.txt", "new");
			expect(new TextDecoder().decode(Option.getOrThrow(yield* blob.get("old.txt")).body)).toBe(
				"new",
			);
			expect(readdirSync(root)).toEqual(["old.txt.obj"]);
		}).pipe(Effect.provide(blobLayer(join(dir, "blob-old")))),
	);
});
