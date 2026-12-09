import { Context, Layer } from "effect";

/** Text sizes diagrams use, in px. diagram.css sets the same sizes on the matching classes. */
export const FontSize = { label: 14, small: 12, title: 16 } as const;
export type FontSize = (typeof FontSize)[keyof typeof FontSize];

/** Line height as a multiple of the font size. */
export const LINE_HEIGHT = 1.4;

export interface Size {
	readonly width: number;
	readonly height: number;
}

/** Measures text before it is drawn, so layouts fit their labels. */
export class TextMeasure extends Context.Service<
	TextMeasure,
	{ readonly width: (text: string, size: FontSize, bold?: boolean) => number }
>()("spacefn-diagram/TextMeasure") {
	/** Fixed-width estimate (0.6em per character), for tests and environments without a canvas. */
	static readonly fixed = Layer.succeed(TextMeasure, {
		width: (text, size) => Array.from(text).length * size * 0.6,
	});

	/** Measures with a canvas in the browser, in the given font family. */
	static readonly canvas = (family: string) => {
		const ctx = document.createElement("canvas").getContext("2d");
		const cache = new Map<string, number>();
		return Layer.succeed(TextMeasure, {
			width: (text, size, bold = false) => {
				const key = `${size}${bold ? "b" : ""}:${text}`;
				const hit = cache.get(key);
				if (hit !== undefined) return hit;
				let w = Array.from(text).length * size * 0.6;
				if (ctx) {
					ctx.font = `${bold ? "600 " : ""}${size}px ${family}`;
					w = ctx.measureText(text).width;
				}
				cache.set(key, w);
				return w;
			},
		});
	};
}

/** The size of a possibly multi-line label. */
export const measureLines = (
	measure: TextMeasure["Service"],
	text: string,
	size: FontSize,
	bold = false,
): Size => {
	const lines = text === "" ? [] : text.split("\n");
	return {
		width: Math.max(0, ...lines.map((line) => measure.width(line, size, bold))),
		height: lines.length * size * LINE_HEIGHT,
	};
};
