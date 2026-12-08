import { describe, expect, it } from "@effect/vitest";
import { Effect, Logger, Option } from "effect";

import { imagesLayer } from "../../src/cloudflare/images.ts";
import { Images } from "../../src/services/images.ts";

const image = { bytes: new Uint8Array([1, 2, 3]), contentType: "image/png" };

/** An Images binding that records each transform and answers `made`, or throws. */
const binding = (made?: string) => {
	const calls: unknown[] = [];
	const IMAGES = {
		input: () => ({
			transform: (options: unknown) => {
				calls.push(options);
				return {
					output: async ({ format }: { format: string }) => {
						if (made === undefined) throw new Error("IMAGES_TRANSFORM_ERROR 9523");
						return {
							response: () => new Response(made),
							contentType: () => format,
						};
					},
				};
			},
		}),
	};
	return { calls, env: { IMAGES } as never };
};

const resizeTwice = (dev: boolean, env: never) =>
	Effect.gen(function* () {
		const images = yield* Images;
		const first = yield* images.resize(image, { width: 8 });
		const second = yield* images.resize(image, { width: 8 });
		return [first, second];
	}).pipe(Effect.provide(imagesLayer(env, dev)));

const warnings = () => {
	const lines: string[] = [];
	const logger = Logger.make(({ logLevel, message }) => {
		if (logLevel === "Warn") lines.push(String((message as unknown[])[0]));
	});
	return { lines, layer: Logger.layer([logger]) };
};

describe("imagesLayer", () => {
	it.effect("resizes through the Images binding, cover by default", () =>
		Effect.gen(function* () {
			const { calls, env } = binding("small");
			const [made] = yield* resizeTwice(false, env);
			const thumb = Option.getOrThrow(made!);
			expect(new TextDecoder().decode(thumb.bytes)).toBe("small");
			expect(thumb.contentType).toBe("image/png");
			expect(calls[0]).toEqual({ width: 8, fit: "cover" });
		}),
	);

	it.effect("fails when the binding does, outside space dev", () =>
		Effect.gen(function* () {
			const { env } = binding();
			const error = yield* Effect.flip(resizeTwice(false, env));
			expect(error._tag).toBe("ImagesError");
		}),
	);

	it.effect("serves the original in space dev, with one warning", () => {
		const { lines, layer } = warnings();
		return Effect.gen(function* () {
			const { env } = binding();
			expect(yield* resizeTwice(true, env)).toEqual([Option.none(), Option.none()]);
			expect(lines).toHaveLength(1);
			expect(lines[0]).toMatch(/space dev serves the originals: .*9523/);
		}).pipe(Effect.provide(layer));
	});
});
