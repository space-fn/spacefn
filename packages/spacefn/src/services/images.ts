/**
 * The Images Capability: resizes an image, for an Attachment's Variants. The
 * Images binding on Cloudflare (`cloudflare/images.ts`), `sharp` on Node, Bun
 * and AWS (`images-sharp.ts`).
 */
import { Context, Effect, Layer, Option, Schema } from "effect";

/** How an image fits a box: filled and cropped, inside it, or inside it but never enlarged. */
export type Fit = "cover" | "contain" | "scale-down";

/** The box an image is resized to. */
export interface ImageTransform {
	readonly width?: number;
	readonly height?: number;
	/** Default `cover`. */
	readonly fit?: Fit;
}

/** An image in the format it came in. */
export interface Image {
	readonly bytes: Uint8Array;
	readonly contentType: string;
}

export class ImagesError extends Schema.TaggedError<ImagesError>()("ImagesError", {
	message: Schema.String,
	cause: Schema.optional(Schema.Defect()),
}) {}

/** The formats a Variant can be made from, and is kept in. */
export const RESIZABLE: ReadonlySet<string> = new Set([
	"image/png",
	"image/jpeg",
	"image/webp",
	"image/avif",
	"image/gif",
]);

export interface ImagesShape {
	/**
	 * `image` resized to `transform`, in its own format; `None` when this
	 * Platform can't make it here (the local binding in `space dev`), so the
	 * original is served instead and nothing is kept.
	 */
	readonly resize: (
		image: Image,
		transform: ImageTransform,
	) => Effect.Effect<Option.Option<Image>, ImagesError>;
}

export class Images extends Context.Service<Images, ImagesShape>()("spacefn/Images") {
	/** Gives each image back as it is, for tests. */
	static readonly unchanged: Layer.Layer<Images> = Layer.succeed(Images, {
		resize: (image) => Effect.succeed(Option.some(image)),
	});
}
