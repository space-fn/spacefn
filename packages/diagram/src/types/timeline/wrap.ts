import type { FontSize, TextMeasure } from "../../measure.ts";

/**
 * Wraps text at spaces so no line is wider than `max`, keeping its own line breaks.
 * A single word wider than `max` stays whole, so callers size boxes by the result, never clip.
 */
export const wrap = (
	measure: TextMeasure["Service"],
	text: string,
	max: number,
	size: FontSize,
	bold = false,
) =>
	text
		.split("\n")
		.flatMap((paragraph) => {
			const lines: string[] = [];
			let line = "";
			for (const word of paragraph.split(/\s+/).filter(Boolean)) {
				const next = line ? `${line} ${word}` : word;
				if (line && measure.width(next, size, bold) > max) {
					lines.push(line);
					line = word;
				} else line = next;
			}
			lines.push(line);
			return lines;
		})
		.join("\n");
