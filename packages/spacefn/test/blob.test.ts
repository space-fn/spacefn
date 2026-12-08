import { describe, expect, it } from "@effect/vitest";
import { Effect, Option, Stream } from "effect";
import { HttpServerResponse } from "effect/http";

import { Blob } from "../src/services/blob.ts";

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

describe("Blob.memory", () => {
	it.effect("stores bytes or text with their content type and size", () =>
		Effect.gen(function* () {
			const blob = yield* Blob;
			yield* blob.put("avatars/1.txt", "hello", { contentType: "text/plain" });
			const object = Option.getOrThrow(yield* blob.get("avatars/1.txt"));
			expect(text(object.body)).toBe("hello");
			expect(object).toMatchObject({ key: "avatars/1.txt", size: 5, contentType: "text/plain" });
			expect(object.uploadedAt).toBeInstanceOf(Date);
		}).pipe(Effect.provide(Blob.memory)),
	);

	it.effect("puts a stream of the size it was given, and opens an object as a stream", () =>
		Effect.gen(function* () {
			const chunks = Stream.make(new Uint8Array([1, 2]), new Uint8Array([3]));
			yield* Blob.put("s", chunks, { size: 3, contentType: "application/x-test" });
			const opened = Option.getOrThrow(yield* Blob.open("s"));
			expect(opened).toMatchObject({ key: "s", size: 3, contentType: "application/x-test" });
			const read = yield* Stream.runCollect(opened.stream);
			expect(read.flatMap((chunk) => [...chunk])).toEqual([1, 2, 3]);
			expect(yield* Blob.open("missing")).toEqual(Option.none());

			for (const size of [2, 4, -1, 1.5]) {
				const error = yield* Effect.flip(Blob.put("bad", chunks, { size }));
				expect(error).toMatchObject({ _tag: "BlobError", operation: "put", key: "bad" });
			}
			expect(yield* Blob.get("bad")).toEqual(Option.none());
		}).pipe(Effect.provide(Blob.memory)),
	);

	it.effect("keeps its own copy of the bytes", () =>
		Effect.gen(function* () {
			const blob = yield* Blob;
			const bytes = new Uint8Array([1, 2, 3]);
			yield* blob.put("b", bytes);
			bytes[0] = 9;
			expect([...Option.getOrThrow(yield* blob.get("b")).body]).toEqual([1, 2, 3]);
		}).pipe(Effect.provide(Blob.memory)),
	);

	it.effect("lists keys by prefix in order, with a limit", () =>
		Effect.gen(function* () {
			const blob = yield* Blob;
			for (const key of ["u/2", "u/1", "x/1", "u/3"]) yield* blob.put(key, key);
			expect(yield* blob.list({ prefix: "u/" })).toEqual(["u/1", "u/2", "u/3"]);
			expect(yield* blob.list({ prefix: "u/", limit: 2 })).toEqual(["u/1", "u/2"]);
			expect(yield* blob.list()).toHaveLength(4);
			// A limit that is no count lists nothing, instead of slicing from the end.
			for (const limit of [-1, 0, 0.5, Number.NaN]) expect(yield* blob.list({ limit })).toEqual([]);
			expect(yield* blob.list({ limit: 2.9 })).toHaveLength(2);
		}).pipe(Effect.provide(Blob.memory)),
	);

	it.effect("refuses an empty key", () =>
		Effect.gen(function* () {
			const blob = yield* Blob;
			expect(yield* Effect.flip(blob.put("", "x"))).toMatchObject({ operation: "put", key: "" });
		}).pipe(Effect.provide(Blob.memory)),
	);

	it.effect("deletes, and a missing key is none", () =>
		Effect.gen(function* () {
			const blob = yield* Blob;
			yield* blob.put("a", "1");
			yield* blob.delete("a");
			yield* blob.delete("never-existed");
			expect(yield* blob.get("a")).toEqual(Option.none());
		}).pipe(Effect.provide(Blob.memory)),
	);
});

describe("Blob.download", () => {
	const object = (key: string, contentType: string | undefined) => ({
		key,
		body: new Uint8Array([1]),
		size: 1,
		contentType,
		uploadedAt: new Date(0),
	});
	const headers = (...args: Parameters<typeof Blob.download>) => {
		const response = HttpServerResponse.toWeb(Blob.download(...args));
		return {
			type: response.headers.get("content-type"),
			disposition: response.headers.get("content-disposition"),
			csp: response.headers.get("content-security-policy"),
		};
	};

	it("is a download unless a displayable type is asked inline", () => {
		expect(headers(object("a/cat.png", "image/png"))).toMatchObject({
			type: "image/png",
			disposition: `attachment; filename="cat.png"; filename*=UTF-8''cat.png`,
		});
		expect(headers(object("a/cat.png", "image/png"), { inline: true }).disposition).toMatch(
			/^inline;/,
		);
		expect(headers(object("a.zip", "application/zip"), { inline: true }).disposition).toMatch(
			/^attachment;/,
		);
	});

	it("never serves HTML, SVG or a script as itself", () => {
		for (const type of ["text/html; charset=utf-8", "image/svg+xml", "text/javascript", undefined])
			expect(headers(object("x", type), { inline: true })).toMatchObject({
				type: "application/octet-stream",
				disposition: expect.stringMatching(/^attachment;/),
				csp: expect.stringContaining("sandbox"),
			});
	});

	it("keeps quotes, line breaks and paths out of the file name", () => {
		const { disposition } = headers(object("k", "text/plain"), {
			filename: 'a"b\r\nSet-Cookie: x=1/é.txt',
		});
		expect(disposition).toBe(
			`attachment; filename="a_b__Set-Cookie: x=1__.txt"; filename*=UTF-8''a_b__Set-Cookie%3A%20x%3D1_%C3%A9.txt`,
		);
	});
});
