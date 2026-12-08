import { Effect, Layer, Option } from "effect";
import { Images, ImagesError, type Image, type ImageTransform } from "spacefn/internal/runtime";

import { binding, type WorkerEnv } from "./bindings.ts";

/** The Worker's Images binding, which the deploy adds when the App uses a bucket. */
export const IMAGES_BINDING = "IMAGES";

type Format = ImageOutputOptions["format"];

const resize = (env: WorkerEnv, image: Image, transform: ImageTransform) =>
	Effect.tryPromise({
		try: async () => {
			const images = binding<ImagesBinding>(env, IMAGES_BINDING, "Images");
			const result = await images
				.input(new Blob([image.bytes as Uint8Array<ArrayBuffer>]).stream())
				.transform({
					...(transform.width === undefined ? {} : { width: transform.width }),
					...(transform.height === undefined ? {} : { height: transform.height }),
					fit: transform.fit ?? "cover",
				})
				.output({ format: image.contentType as Format });
			const bytes = new Uint8Array(await result.response().arrayBuffer());
			return { bytes, contentType: result.contentType() };
		},
		catch: (cause) =>
			new ImagesError({ message: "The Images binding couldn't resize the image", cause }),
	});

/**
 * Images on the Worker's Images binding. In `space dev` (`dev`), a Variant
 * the local binding can't make (it runs on sharp) is served as the original,
 * with one warning, so a page still shows its images.
 */
export const imagesLayer = (env: WorkerEnv, dev = false): Layer.Layer<Images> => {
	let warned = false;
	return Layer.succeed(Images, {
		resize: (image, transform) => {
			const made = Effect.map(resize(env, image, transform), Option.some);
			if (!dev) return made;
			return Effect.catch(made, (error) =>
				Effect.gen(function* () {
					if (!warned) {
						warned = true;
						yield* Effect.logWarning(
							`The local Images binding couldn't make a Variant, so space dev serves the originals: ${error.cause instanceof Error ? error.cause.message : error.message}`,
						);
					}
					return Option.none<Image>();
				}),
			);
		},
	});
};
