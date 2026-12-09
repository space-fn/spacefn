import { Effect } from "effect";

import { frame, markers } from "../../frame.ts";
import { FontSize, LINE_HEIGHT, measureLines, TextMeasure } from "../../measure.ts";
import { type Box, el, num, type Point, polygon, textBlock } from "../../svg.ts";
import type { DrawContext } from "../types.ts";
import type { BlockDiagram, Shape } from "./parse.ts";

const PAD_X = 16;
const PAD_Y = 10;
const GAP = 12;
const GROUP_PAD = 12;
const MIN_W = 60;

interface Size {
	width: number;
	height: number;
}

const sizeOf = (shape: Shape, text: Size): Size => {
	const w = Math.max(MIN_W, text.width + 2 * PAD_X);
	const h = Math.max(text.height, FontSize.label * LINE_HEIGHT) + 2 * PAD_Y;
	switch (shape) {
		case "circle": {
			const d = Math.max(text.width, text.height) + 2 * PAD_Y;
			return { width: d, height: d };
		}
		case "diamond":
			return { width: w + h, height: h * 1.6 };
		case "hexagon":
			return { width: w + h / 2, height: h };
		case "cylinder":
			return { width: w, height: h + 16 };
		default:
			return { width: w, height: h };
	}
};

const shapeSvg = (shape: Shape, b: Box) => {
	const { x, y, width: w, height: h } = b;
	const cls = "diagram-shape";
	const cx = x + w / 2;
	const cy = y + h / 2;
	switch (shape) {
		case "rect":
		case "round":
			return el("rect", { class: `${cls} diagram-block-${shape}`, x, y, width: w, height: h });
		case "stadium":
			return el("rect", { class: cls, x, y, width: w, height: h, rx: h / 2 });
		case "subroutine":
			return (
				el("rect", { class: cls, x, y, width: w, height: h }) +
				el("path", {
					class: "diagram-shape-line",
					d: `M${num(x + 8)} ${num(y)}V${num(y + h)}M${num(x + w - 8)} ${num(y)}V${num(y + h)}`,
				})
			);
		case "circle":
			return el("circle", { class: cls, cx, cy, r: Math.min(w, h) / 2 });
		case "diamond":
			return el("path", {
				class: cls,
				d: polygon([
					{ x: cx, y },
					{ x: x + w, y: cy },
					{ x: cx, y: y + h },
					{ x, y: cy },
				]),
			});
		case "hexagon": {
			const q = Math.min(h / 4, w / 4);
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
		case "cylinder": {
			const ry = 8;
			const rx = w / 2;
			return (
				el("path", {
					class: cls,
					d: `M${num(x)} ${num(y + ry)}A${num(rx)} ${ry} 0 0 1 ${num(x + w)} ${num(y + ry)}V${num(y + h - ry)}A${num(rx)} ${ry} 0 0 1 ${num(x)} ${num(y + h - ry)}Z`,
				}) +
				el("path", {
					class: "diagram-shape-line",
					d: `M${num(x)} ${num(y + ry)}A${num(rx)} ${ry} 0 0 0 ${num(x + w)} ${num(y + ry)}`,
				})
			);
		}
	}
};

/** Where the line from a box's centre toward `to` leaves the box (or circle). */
const exit = (b: Box, circle: boolean, to: Point): Point => {
	const c = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
	const dx = to.x - c.x;
	const dy = to.y - c.y;
	if (dx === 0 && dy === 0) return c;
	const t = circle
		? Math.min(b.width, b.height) / 2 / Math.hypot(dx, dy)
		: Math.min(
				dx ? b.width / 2 / Math.abs(dx) : Number.POSITIVE_INFINITY,
				dy ? b.height / 2 / Math.abs(dy) : Number.POSITIVE_INFINITY,
			);
	return { x: c.x + dx * t, y: c.y + dy * t };
};

interface Grid {
	cols: number;
	/** Per child: column, row, span. */
	cells: Array<{ i: number; col: number; row: number; span: number }>;
	rows: number;
}

const gridOf = (
	kids: ReadonlyArray<number>,
	spans: ReadonlyArray<number>,
	columns: number | undefined,
): Grid => {
	const cols = Math.max(1, columns ?? kids.reduce((s, i) => s + spans[i]!, 0));
	const cells: Grid["cells"] = [];
	let col = 0;
	let row = 0;
	for (const i of kids) {
		const span = Math.min(spans[i]!, cols);
		if (col + span > cols) {
			col = 0;
			row++;
		}
		cells.push({ i, col, row, span });
		col += span;
	}
	return { cols, cells, rows: kids.length ? row + 1 : 0 };
};

/** Blocks in a grid per group: measured, then stretched to fill their cells. */
export const draw = Effect.fn("block.draw")(function* (diagram: BlockDiagram, ctx: DrawContext) {
	const measure = yield* TextMeasure;
	const blocks = diagram.blocks;
	const ROOT = -1;
	const kids = new Map<number, number[]>([[ROOT, []]]);
	blocks.forEach((b, i) => {
		if (b.kind === "group") kids.set(i, []);
		kids.get(b.parent ?? ROOT)!.push(i);
	});
	const spans = blocks.map((b) => b.span);
	const columnsOf = (g: number) => (g === ROOT ? diagram.columns : blocks[g]!.columns);
	const padOf = (g: number) => (g === ROOT ? 0 : GROUP_PAD);

	// Natural sizes, children first.
	const natural: Size[] = [];
	const grids = new Map<number, { grid: Grid; cellW: number; rowH: number[] }>();
	const sizeGroup = (g: number): Size => {
		const children = kids.get(g)!;
		for (const i of children) natural[i] = sizeBlock(i);
		const grid = gridOf(children, spans, columnsOf(g));
		const cellW = Math.max(
			0,
			...grid.cells.map((c) => (natural[c.i]!.width - (c.span - 1) * GAP) / c.span),
		);
		const rowH = Array.from({ length: grid.rows }, (_, r) =>
			Math.max(0, ...grid.cells.filter((c) => c.row === r).map((c) => natural[c.i]!.height)),
		);
		grids.set(g, { grid, cellW, rowH });
		const pad = padOf(g);
		return {
			width: grid.cols * cellW + (grid.cols - 1) * GAP + 2 * pad,
			height: rowH.reduce((s, h) => s + h, 0) + Math.max(0, grid.rows - 1) * GAP + 2 * pad,
		};
	};
	const sizeBlock = (i: number): Size => {
		const b = blocks[i]!;
		if (b.kind === "group") return sizeGroup(i);
		if (b.kind === "space") return { width: 0, height: FontSize.label * LINE_HEIGHT };
		return sizeOf(b.shape, measureLines(measure, b.label, FontSize.label));
	};
	const total = sizeGroup(ROOT);

	// Placement, parents first: each group's grid stretches to the box it was given.
	const boxes: Box[] = [];
	const place = (g: number, box: Box) => {
		const { grid, rowH } = grids.get(g)!;
		const pad = padOf(g);
		const inner = {
			x: box.x + pad,
			y: box.y + pad,
			width: box.width - 2 * pad,
			height: box.height - 2 * pad,
		};
		const cellW = (inner.width - (grid.cols - 1) * GAP) / grid.cols;
		const used = rowH.reduce((s, h) => s + h, 0) + Math.max(0, grid.rows - 1) * GAP;
		const extra = grid.rows ? (inner.height - used) / grid.rows : 0;
		const tops = rowH.map(
			(_, r) => inner.y + rowH.slice(0, r).reduce((s, h) => s + h + extra + GAP, 0),
		);
		for (const c of grid.cells) {
			const b = {
				x: inner.x + c.col * (cellW + GAP),
				y: tops[c.row]!,
				width: c.span * cellW + (c.span - 1) * GAP,
				height: rowH[c.row]! + extra,
			};
			boxes[c.i] = b;
			if (blocks[c.i]!.kind === "group") place(c.i, b);
		}
	};
	place(ROOT, { x: 0, y: 0, ...total });

	const groups = blocks.flatMap((b, i) =>
		b.kind === "group" ? [el("rect", { class: "diagram-cluster-box", ...boxes[i]! })] : [],
	);
	const nodes = blocks.flatMap((b, i) => {
		if (b.kind !== "node") return [];
		const box = boxes[i]!;
		return [
			el(
				"g",
				{ class: `diagram-node diagram-block-node-${b.shape}` },
				shapeSvg(b.shape, box),
				textBlock(
					b.label,
					{ x: box.x + box.width / 2, y: box.y + box.height / 2 },
					FontSize.label,
					"diagram-label",
				),
			),
		];
	});
	const indexOf = new Map(
		blocks.flatMap((b, i) => (b.id === undefined ? [] : [[b.id, i] as const])),
	);
	const edges = diagram.edges.map((e) => {
		const a = boxes[indexOf.get(e.from)!]!;
		const b = boxes[indexOf.get(e.to)!]!;
		const ca = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
		const cb = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
		const from = exit(a, blocks[indexOf.get(e.from)!]!.shape === "circle", cb);
		const to = exit(b, blocks[indexOf.get(e.to)!]!.shape === "circle", ca);
		const path = el("path", {
			class: "diagram-edge diagram-edge-solid",
			d: `M${num(from.x)} ${num(from.y)}L${num(to.x)} ${num(to.y)}`,
			"marker-end": e.arrow ? `url(#${ctx.id}-arrow)` : undefined,
		});
		if (!e.label) return path;
		const at = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
		const size = measureLines(measure, e.label, FontSize.small);
		return el(
			"g",
			{ class: "diagram-edge-group" },
			path,
			el("rect", {
				class: "diagram-edge-label-box",
				x: at.x - size.width / 2 - 4,
				y: at.y - size.height / 2 - 2,
				width: size.width + 8,
				height: size.height + 4,
			}),
			textBlock(e.label, at, FontSize.small, "diagram-edge-label"),
		);
	});

	return frame({
		type: "block",
		title: diagram.title,
		width: total.width,
		height: total.height,
		defs: markers(ctx.id),
		body: [...groups, ...nodes, ...edges].join(""),
	});
});
