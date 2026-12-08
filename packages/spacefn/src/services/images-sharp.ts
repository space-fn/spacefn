/**
 * Images on `sharp`, for Node, Bun and AWS, as `spacefn/internal/sharp`: kept out
 * of the shared runtime, so a Worker's bundle never sees its dynamic import.
 */
import { Effect, Layer, Option } from "effect";

import { Images, ImagesError } from "./images.ts";

/** The `sharp` module's default export, as far as the driver uses it. */
type Sharp = (input: Uint8Array) => {
	resize(options: {
		width?: number;
		height?: number;
		fit: "cover" | "inside";
		withoutEnlargement: boolean;
	}): { toBuffer(): Promise<Uint8Array> };
};

// A name in a variable, so bundlers leave sharp, a native module, out of the build.
const SHARP = "sharp";

const loadSharp = Effect.tryPromise({
	try: async () => ((await import(/* @vite-ignore */ SHARP)) as { default: Sharp }).default,
	catch: (cause) =>
		new ImagesError({
			message:
				"Image Variants need sharp on this Platform: add it to the App's dependencies (pnpm add sharp)",
			cause,
		}),
});

/** Images on `sharp`, an optional peer dependency, loaded on the first Variant. */
export const sharpImages: Layer.Layer<Images> = Layer.effect(
	Images,
	Effect.gen(function* () {
		const sharp = yield* Effect.cached(loadSharp);
		return {
			resize: (image, transform) =>
				Effect.gen(function* () {
					const make = yield* sharp;
					const fit = transform.fit ?? "cover";
					const bytes = yield* Effect.tryPromise({
						try: () =>
							make(image.bytes)
								.resize({
									...(transform.width === undefined ? {} : { width: transform.width }),
									...(transform.height === undefined ? {} : { height: transform.height }),
									fit: fit === "cover" ? "cover" : "inside",
									withoutEnlargement: fit === "scale-down",
								})
								.toBuffer(),
						catch: (cause) =>
							new ImagesError({ message: "sharp couldn't resize the image", cause }),
					});
					return Option.some({ bytes: new Uint8Array(bytes), contentType: image.contentType });
				}),
		};
	}),
);
