import { describe, expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import sharp from "sharp";

import { sharpImages } from "../src/services/images-sharp.ts";
import { Images } from "../src/services/images.ts";

const png = (width: number, height: number) =>
	sharp({ create: { width, height, channels: 3, background: "#c00" } })
		.png()
		.toBuffer()
		.then((buffer) => new Uint8Array(buffer));

const size = (bytes: Uint8Array) =>
	sharp(bytes)
		.metadata()
		.then(({ width, height, format }) => ({ width, height, format }));

const resize = (bytes: Uint8Array, transform: Parameters<Images["Service"]["resize"]>[1]) =>
	Effect.gen(function* () {
		const images = yield* Images;
		return Option.getOrThrow(yield* images.resize({ bytes, contentType: "image/png" }, transform));
	}).pipe(Effect.provide(sharpImages));

describe("sharpImages", () => {
	it.effect("resizes in the image's own format, cover by default", () =>
		Effect.gen(function* () {
			const image = yield* Effect.promise(() => png(40, 20));
			const thumb = yield* resize(image, { width: 10, height: 10 });
			expect(thumb.contentType).toBe("image/png");
			expect(yield* Effect.promise(() => size(thumb.bytes))).toEqual({
				width: 10,
				height: 10,
				format: "png",
			});

			const contained = yield* resize(image, { width: 10, height: 10, fit: "contain" });
			expect(yield* Effect.promise(() => size(contained.bytes))).toMatchObject({
				width: 10,
				height: 5,
			});

			const notEnlarged = yield* resize(image, { width: 80, fit: "scale-down" });
			expect(yield* Effect.promise(() => size(notEnlarged.bytes))).toMatchObject({
				width: 40,
				height: 20,
			});
		}),
	);

	it.effect("fails with ImagesError on bytes that aren't an image", () =>
		Effect.gen(function* () {
			const error = yield* Effect.flip(resize(new Uint8Array([1, 2, 3]), { width: 4 }));
			expect(error._tag).toBe("ImagesError");
		}),
	);
});
