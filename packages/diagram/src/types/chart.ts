/** Helpers the chart types (pie, quadrant, xychart, sankey, packet, treemap, radar) share. */

import { FontSize, LINE_HEIGHT, type TextMeasure } from "../measure.ts";
import { el, textBlock } from "../svg.ts";

/** The class for the i-th series' hue, cycling through the five `--docs-diagram` hues. */
export const hue = (i: number) => `diagram-hue-${(i % 5) + 1}`;

/** A finite number, or undefined. */
export const toNumber = (text: string) => {
	const t = text.trim();
	if (t === "") return undefined;
	const n = Number(t);
	return Number.isFinite(n) ? n : undefined;
};

/** A number for a label: at most two decimals, no trailing zeros. */
export const format = (n: number) => String(Math.round(n * 100) / 100);

/** Round tick values covering `[min, max]`, about `count` steps apart. */
export const ticks = (min: number, max: number, count = 5) => {
	if (!(max > min)) return [min];
	const raw = (max - min) / count;
	const mag = 10 ** Math.floor(Math.log10(raw));
	const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
	const out: number[] = [];
	for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step)
		out.push(Number(v.toPrecision(12)));
	return out;
};

/** Splits a list at commas outside double quotes, keeping each item's offset in `text`. */
export const splitList = (text: string) => {
	const items: Array<{ text: string; offset: number }> = [];
	let quoted = false;
	let start = 0;
	for (let i = 0; i <= text.length; i++) {
		const ch = text[i];
		if (ch === '"') quoted = !quoted;
		else if (i === text.length || (!quoted && ch === ",")) {
			const raw = text.slice(start, i);
			const lead = raw.length - raw.trimStart().length;
			items.push({ text: raw.trim(), offset: start + lead });
			start = i + 1;
		}
	}
	return items;
};

/** Accessibility statements every chart ignores. */
export const IGNORED = /^(accTitle|accDescr)\b/;

/** A vertical legend: one swatch per entry in its series hue. */
export const legend = (
	measure: TextMeasure["Service"],
	entries: ReadonlyArray<{ readonly text: string; readonly hue: number }>,
	x: number,
	y: number,
) => {
	const row = FontSize.label * LINE_HEIGHT + 4;
	const swatch = 12;
	const width =
		swatch + 8 + Math.max(0, ...entries.map((e) => measure.width(e.text, FontSize.label)));
	const svg = entries.map((e, i) => {
		const cy = y + i * row + row / 2;
		return el(
			"g",
			{ class: "diagram-legend-item" },
			el("rect", {
				class: `diagram-legend-swatch ${hue(e.hue)}`,
				x,
				y: cy - swatch / 2,
				width: swatch,
				height: swatch,
			}),
			textBlock(
				e.text,
				{ x: x + swatch + 8, y: cy },
				FontSize.label,
				"diagram-legend-label",
				"start",
			),
		);
	});
	return { svg: el("g", { class: "diagram-legend" }, ...svg), width, height: entries.length * row };
};
