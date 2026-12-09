import { Effect } from "effect";

import { frame } from "../../frame.ts";
import { FontSize, TextMeasure } from "../../measure.ts";
import { el, num, textBlock } from "../../svg.ts";
import { format, hue } from "../chart.ts";
import type { DrawContext } from "../types.ts";
import type { Sankey } from "./parse.ts";

const HEIGHT = 400;
const NODE = 14;
const PAD = 16;
const COLUMN = 180;
const LABEL_GAP = 6;

interface Node {
	readonly i: number;
	column: number;
	value: number;
	y: number;
	h: number;
}

/** Pushes overlapping nodes in a column apart, keeping them inside `[0, HEIGHT]`. */
const settle = (column: Node[]) => {
	column.sort((a, b) => a.y - b.y);
	let y = 0;
	for (const n of column) {
		n.y = Math.max(n.y, y);
		y = n.y + n.h + PAD;
	}
	let bottom = HEIGHT;
	for (const n of [...column].reverse()) {
		n.y = Math.min(n.y, bottom - n.h);
		bottom = n.y - PAD;
	}
};

export const draw = Effect.fn("sankey.draw")(function* (sankey: Sankey, _ctx: DrawContext) {
	const measure = yield* TextMeasure;
	const nodes: Node[] = sankey.nodes.map((_, i) => ({ i, column: 0, value: 0, y: 0, h: 0 }));
	const ins = nodes.map(() => 0);
	const outs = nodes.map(() => 0);
	for (const l of sankey.links) {
		outs[l.source]! += l.value;
		ins[l.target]! += l.value;
	}
	// Columns by longest path from a source; the graph has no loops, so this settles.
	for (let changed = true; changed;) {
		changed = false;
		for (const l of sankey.links) {
			const c = nodes[l.source]!.column + 1;
			if (nodes[l.target]!.column < c) {
				nodes[l.target]!.column = c;
				changed = true;
			}
		}
	}
	const last = Math.max(...nodes.map((n) => n.column));
	for (const n of nodes) {
		n.value = Math.max(ins[n.i]!, outs[n.i]!);
		if (outs[n.i] === 0) n.column = last;
	}
	const columns = Array.from({ length: last + 1 }, (_, c) => nodes.filter((n) => n.column === c));
	const ky = Math.min(
		...columns
			.filter((c) => c.length)
			.map((c) => (HEIGHT - (c.length - 1) * PAD) / c.reduce((s, n) => s + n.value, 0)),
	);
	for (const column of columns) {
		let y = 0;
		for (const n of column) {
			n.h = Math.max(1, n.value * ky);
			n.y = y;
			y += n.h + PAD;
		}
		// Centre a short column.
		const shift = (HEIGHT - (y - PAD)) / 2;
		for (const n of column) n.y += shift;
	}
	const centre = (n: Node) => n.y + n.h / 2;
	// Relax: move each node toward the weighted centre of its neighbours, then undo overlaps.
	for (let pass = 0; pass < 6; pass++) {
		const forward = pass % 2 === 0;
		for (const column of forward ? columns : [...columns].reverse()) {
			for (const n of column) {
				let weight = 0;
				let sum = 0;
				for (const l of sankey.links) {
					const other = forward
						? l.target === n.i && nodes[l.source]
						: l.source === n.i && nodes[l.target];
					if (!other) continue;
					weight += l.value;
					sum += centre(other) * l.value;
				}
				if (weight > 0) n.y += (sum / weight - centre(n)) * 0.5;
			}
			settle(column);
		}
	}
	// Each link's band at both ends, stacked in the order of the node at the other end.
	const startOf = new Map<number, number>();
	const endOf = new Map<number, number>();
	for (const n of nodes) {
		const order = (side: "source" | "target") =>
			sankey.links
				.map((l, k) => ({ l, k }))
				.filter(({ l }) => l[side] === n.i)
				.sort(
					(a, b) =>
						centre(nodes[a.l[side === "source" ? "target" : "source"]]!) -
						centre(nodes[b.l[side === "source" ? "target" : "source"]]!),
				);
		let y = n.y;
		for (const { l, k } of order("source")) {
			startOf.set(k, y);
			y += l.value * ky;
		}
		y = n.y;
		for (const { l, k } of order("target")) {
			endOf.set(k, y);
			y += l.value * ky;
		}
	}
	const x = (n: Node) => n.column * COLUMN;
	const links = sankey.links.map((l, k) => {
		const x0 = x(nodes[l.source]!) + NODE;
		const x1 = x(nodes[l.target]!);
		const xm = (x0 + x1) / 2;
		const s0 = startOf.get(k)!;
		const t0 = endOf.get(k)!;
		const h = l.value * ky;
		const d = [
			`M${num(x0)} ${num(s0)}`,
			`C${num(xm)} ${num(s0)} ${num(xm)} ${num(t0)} ${num(x1)} ${num(t0)}`,
			`L${num(x1)} ${num(t0 + h)}`,
			`C${num(xm)} ${num(t0 + h)} ${num(xm)} ${num(s0 + h)} ${num(x0)} ${num(s0 + h)}Z`,
		].join("");
		return el("path", { class: `diagram-sankey-link ${hue(l.source)}`, d });
	});
	// Labels sit right of their node, or left of it in the last column.
	let left = 0;
	let right = last * COLUMN + NODE;
	const labels = nodes.map((n) => {
		const text = `${sankey.nodes[n.i]} ${format(n.value)}`;
		const w = measure.width(text, FontSize.small);
		const end = n.column === last && last > 0;
		const at = { x: end ? x(n) - LABEL_GAP : x(n) + NODE + LABEL_GAP, y: centre(n) };
		if (end) left = Math.min(left, at.x - w);
		else right = Math.max(right, at.x + w);
		return textBlock(text, at, FontSize.small, "diagram-sankey-label", end ? "end" : "start");
	});
	const rects = nodes.map((n) =>
		el("rect", {
			class: `diagram-sankey-node ${hue(n.i)}`,
			x: x(n),
			y: num(n.y),
			width: NODE,
			height: num(n.h),
		}),
	);
	return frame({
		type: "sankey",
		title: sankey.title,
		width: right - left,
		height: HEIGHT,
		body: el(
			"g",
			{ transform: `translate(${num(-left)} 0)` },
			el("g", { class: "diagram-sankey-links" }, ...links),
			...rects,
			...labels,
		),
	});
});
