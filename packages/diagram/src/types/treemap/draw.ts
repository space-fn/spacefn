import { Effect } from "effect";

import { frame } from "../../frame.ts";
import { FontSize, LINE_HEIGHT, TextMeasure } from "../../measure.ts";
import { type Box, el, num, textBlock } from "../../svg.ts";
import { format, hue } from "../chart.ts";
import type { DrawContext } from "../types.ts";
import type { Treemap } from "./parse.ts";

const WIDTH = 640;
const HEIGHT = 400;
/** A section's label band, and the inset around its children. */
const HEADER = 22;
const INSET = 4;

interface Weighted {
	readonly index: number;
	readonly value: number;
}

const worst = (row: ReadonlyArray<Weighted>, side: number, scale: number) => {
	const sum = row.reduce((s, r) => s + r.value, 0) * scale;
	const max = Math.max(...row.map((r) => r.value)) * scale;
	const min = Math.min(...row.map((r) => r.value)) * scale;
	return Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min));
};

/** Squarified treemap (Bruls et al.): rows along the short side, closed when the aspect ratio stops improving. */
const squarify = (items: ReadonlyArray<Weighted>, box: Box) => {
	const out = new Map<number, Box>();
	const total = items.reduce((s, i) => s + i.value, 0);
	if (total <= 0 || box.width <= 0 || box.height <= 0) return out;
	const scale = (box.width * box.height) / total;
	let { x, y, width: w, height: h } = box;
	const queue = [...items].sort((a, b) => b.value - a.value);
	while (queue.length) {
		const side = Math.min(w, h);
		const row = [queue.shift()!];
		while (queue.length && worst([...row, queue[0]!], side, scale) <= worst(row, side, scale))
			row.push(queue.shift()!);
		const thick = (row.reduce((s, r) => s + r.value, 0) * scale) / side;
		let along = 0;
		for (const r of row) {
			const len = (r.value * scale) / thick;
			out.set(
				r.index,
				w >= h
					? { x, y: y + along, width: thick, height: len }
					: { x: x + along, y, width: len, height: thick },
			);
			along += len;
		}
		if (w >= h) {
			x += thick;
			w -= thick;
		} else {
			y += thick;
			h -= thick;
		}
	}
	return out;
};

export const draw = Effect.fn("treemap.draw")(function* (treemap: Treemap, _ctx: DrawContext) {
	const measure = yield* TextMeasure;
	const items = treemap.items;
	const children = items.map((_, i) => items.flatMap((c, k) => (c.parent === i ? [k] : [])));
	const top = items.flatMap((c, k) => (c.parent === -1 ? [k] : []));
	const totals: number[] = [];
	const total = (i: number): number =>
		(totals[i] ??= items[i]!.value ?? children[i]!.reduce((s, c) => s + total(c), 0));
	const parts: string[] = [];
	const fits = (text: string, box: Box, lines: number) =>
		measure.width(text, FontSize.small) <= box.width - 8 &&
		lines * FontSize.small * LINE_HEIGHT <= box.height - 4;
	const place = (indices: ReadonlyArray<number>, box: Box, shade: (i: number) => string) => {
		const boxes = squarify(
			indices.map((index) => ({ index, value: total(index) })).filter((w) => w.value > 0),
			box,
		);
		for (const [i, b] of boxes) {
			const item = items[i]!;
			const cls = shade(i);
			const rect = { x: num(b.x), y: num(b.y), width: num(b.width), height: num(b.height) };
			if (item.value !== undefined) {
				const text = `${item.label}\n${format(item.value)}`;
				const centre = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
				parts.push(
					el(
						"g",
						{ class: "diagram-treemap-leaf" },
						el("rect", { class: `diagram-treemap-leaf-box ${cls}`, ...rect }),
						fits(item.label, b, 2)
							? textBlock(text, centre, FontSize.small, "diagram-treemap-label")
							: "",
					),
				);
				continue;
			}
			parts.push(
				el(
					"g",
					{ class: "diagram-treemap-section" },
					el("rect", { class: `diagram-treemap-section-box ${cls}`, ...rect }),
					fits(item.label, { ...b, height: HEADER }, 1)
						? textBlock(
								item.label,
								{ x: b.x + 6, y: b.y + HEADER / 2 },
								FontSize.small,
								"diagram-treemap-section-label",
								"start",
							)
						: "",
				),
			);
			place(
				children[i]!,
				{
					x: b.x + INSET,
					y: b.y + HEADER,
					width: b.width - 2 * INSET,
					height: b.height - HEADER - INSET,
				},
				() => cls,
			);
		}
	};
	// Each top-level item takes a hue that its whole subtree keeps.
	place(top, { x: 0, y: 0, width: WIDTH, height: HEIGHT }, (i) => hue(top.indexOf(i)));
	return frame({
		type: "treemap",
		title: treemap.title,
		width: WIDTH,
		height: HEIGHT,
		body: parts.join(""),
	});
});
