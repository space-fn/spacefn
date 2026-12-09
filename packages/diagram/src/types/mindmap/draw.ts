import { Effect } from "effect";

import { frame } from "../../frame.ts";
import { FontSize, LINE_HEIGHT, measureLines, TextMeasure } from "../../measure.ts";
import { type Box, el, num, type Point, polygon, textBlock } from "../../svg.ts";
import type { DrawContext } from "../types.ts";
import type { Mindmap, Shape } from "./parse.ts";

const PAD_X = 14;
const PAD_Y = 8;
const H_GAP = 44;
const V_GAP = 12;

const sizeOf = (shape: Shape, text: { width: number; height: number }) => {
	const w = text.width + 2 * PAD_X;
	const h = Math.max(text.height, FontSize.label * LINE_HEIGHT) + 2 * PAD_Y;
	switch (shape) {
		case "circle": {
			const d = Math.max(text.width, text.height) + 2 * PAD_Y;
			return { width: d, height: d };
		}
		case "bang":
			return { width: w + 24, height: h + 20 };
		case "cloud":
			return { width: w + 16, height: h + 10 };
		case "hexagon":
			return { width: w + h / 2, height: h };
		default:
			return { width: w, height: h };
	}
};

const shapeSvg = (shape: Shape, b: Box) => {
	const { x, y, width: w, height: h } = b;
	const cx = x + w / 2;
	const cy = y + h / 2;
	const cls = "diagram-mind-shape";
	switch (shape) {
		case "default":
			return (
				el("rect", { class: `${cls} diagram-mind-default`, x, y, width: w, height: h }) +
				el("path", { class: "diagram-mind-underline", d: `M${num(x)} ${num(y + h)}H${num(x + w)}` })
			);
		case "square":
			return el("rect", { class: `${cls} diagram-mind-square`, x, y, width: w, height: h });
		case "rounded":
			return el("rect", { class: cls, x, y, width: w, height: h, rx: Math.min(h / 2, 14) });
		case "circle":
			return el("circle", { class: cls, cx, cy, r: w / 2 });
		case "hexagon": {
			const q = h / 4;
			return el("path", {
				class: cls,
				d: polygon([
					{ x: x + q, y },
					{ x: x + w - q, y },
					{ x: x + w, y: cy },
					{ x: x + w - q, y: y + h },
					{ x: x + q, y: y + h },
					{ x, y: cy },
				]),
			});
		}
		case "bang": {
			// A burst: points alternate between the outer ellipse and an inner one.
			const spikes = 12;
			const pts: Point[] = [];
			for (let i = 0; i < spikes * 2; i++) {
				const a = (Math.PI * i) / spikes;
				const k = i % 2 ? 0.78 : 1;
				pts.push({ x: cx + (Math.cos(a) * w * k) / 2, y: cy + (Math.sin(a) * h * k) / 2 });
			}
			return el("path", { class: cls, d: polygon(pts) });
		}
		case "cloud": {
			// Bumps along the top and bottom, round ends.
			const r = h / 4;
			const n = Math.max(2, Math.round((w - h) / (2 * r)));
			const step = (w - h / 2) / n;
			let d = `M${num(x + h / 4)} ${num(y + r)}`;
			for (let i = 0; i < n; i++) d += `a${num(step / 2)} ${num(r)} 0 0 1 ${num(step)} 0`;
			d += `a${num(h / 4)} ${num(h / 4)} 0 0 1 0 ${num(h / 2)}`;
			for (let i = 0; i < n; i++) d += `a${num(step / 2)} ${num(r)} 0 0 1 ${num(-step)} 0`;
			d += `a${num(h / 4)} ${num(h / 4)} 0 0 1 0 ${num(-h / 2)}Z`;
			return el("path", { class: cls, d });
		}
	}
};

export const draw = Effect.fn("mindmap.draw")(function* (map: Mindmap, _ctx: DrawContext) {
	const measure = yield* TextMeasure;
	const n = map.nodes.length;
	const labels = map.nodes.map((node) =>
		measureLines(measure, node.label, FontSize.label, node.depth === 0),
	);
	const sizes = map.nodes.map((node, i) => sizeOf(node.shape, labels[i]!));
	const children: number[][] = map.nodes.map(() => []);
	map.nodes.forEach((node, i) => {
		if (node.parent !== undefined) children[node.parent]!.push(i);
	});

	// Each first-level branch keeps one hue; its side alternates in halves: first half right.
	const top = children[0]!;
	const branchOf = Array.from({ length: n }, () => 0);
	const side = Array.from({ length: n }, (): 1 | -1 => 1);
	const assign = (i: number, branch: number, s: 1 | -1) => {
		branchOf[i] = branch;
		side[i] = s;
		for (const c of children[i]!) assign(c, branch, s);
	};
	const half = Math.ceil(top.length / 2);
	top.forEach((c, k) => assign(c, k, k < half ? 1 : -1));

	// Subtree heights, then place children centred on their parent.
	const span = Array.from({ length: n }, () => 0);
	const measureSpan = (i: number): number => {
		const kids = children[i]!;
		const sum = kids.reduce((s, c) => s + measureSpan(c), 0) + V_GAP * Math.max(0, kids.length - 1);
		span[i] = Math.max(sizes[i]!.height, sum);
		return span[i]!;
	};
	for (const c of top) measureSpan(c);

	const centre: Point[] = [];
	centre[0] = { x: 0, y: 0 };
	const place = (kids: ReadonlyArray<number>, parent: number, s: 1 | -1) => {
		const total = kids.reduce((sum, c) => sum + span[c]!, 0) + V_GAP * Math.max(0, kids.length - 1);
		let y = centre[parent]!.y - total / 2;
		for (const c of kids) {
			const px = centre[parent]!.x + (s * sizes[parent]!.width) / 2;
			centre[c] = { x: px + s * (H_GAP + sizes[c]!.width / 2), y: y + span[c]! / 2 };
			y += span[c]! + V_GAP;
			place(children[c]!, c, s);
		}
	};
	place(top.slice(0, half), 0, 1);
	place(top.slice(half), 0, -1);

	const boxes = map.nodes.map((_, i) => ({
		x: centre[i]!.x - sizes[i]!.width / 2,
		y: centre[i]!.y - sizes[i]!.height / 2,
		width: sizes[i]!.width,
		height: sizes[i]!.height,
	}));
	const minX = Math.min(...boxes.map((b) => b.x));
	const minY = Math.min(...boxes.map((b) => b.y));
	const maxX = Math.max(...boxes.map((b) => b.x + b.width));
	const maxY = Math.max(...boxes.map((b) => b.y + b.height));
	const shifted = boxes.map((b) => ({ ...b, x: b.x - minX, y: b.y - minY }));

	const hueOf = (i: number) => (i === 0 ? "root" : `hue-${(branchOf[i]! % 5) + 1}`);
	const edges = map.nodes.flatMap((node, i) => {
		if (node.parent === undefined) return [];
		const a = shifted[node.parent]!;
		const b = shifted[i]!;
		const s = side[i]!;
		const from = { x: a.x + a.width / 2 + (s * a.width) / 2, y: a.y + a.height / 2 };
		const to = { x: b.x + b.width / 2 - (s * b.width) / 2, y: b.y + b.height / 2 };
		// Leave the root from its centre's edge, other nodes from their underline.
		if (node.parent !== 0 && map.nodes[node.parent]!.shape === "default") from.y = a.y + a.height;
		if (node.shape === "default") to.y = b.y + b.height;
		const mid = (from.x + to.x) / 2;
		return [
			el("path", {
				class: `diagram-mind-edge diagram-mind-${hueOf(i)} diagram-mind-depth-${Math.min(node.depth, 4)}`,
				d: `M${num(from.x)} ${num(from.y)}C${num(mid)} ${num(from.y)} ${num(mid)} ${num(to.y)} ${num(to.x)} ${num(to.y)}`,
			}),
		];
	});

	const nodes = map.nodes.map((node, i) => {
		const b = shifted[i]!;
		// A plain root is drawn rounded: an underline alone would lose it in the middle.
		const shape = i === 0 && node.shape === "default" ? "rounded" : node.shape;
		return el(
			"g",
			{ class: `diagram-mind-node diagram-mind-${hueOf(i)} diagram-mind-shape-${shape}` },
			shapeSvg(shape, b),
			textBlock(
				node.label,
				{ x: b.x + b.width / 2, y: b.y + b.height / 2 },
				FontSize.label,
				"diagram-mind-label",
			),
		);
	});

	return frame({
		type: "mindmap",
		title: map.title,
		width: maxX - minX,
		height: maxY - minY,
		body: [...edges, ...nodes].join(""),
	});
});
