import { Effect } from "effect";

import { frame, markers } from "../../frame.ts";
import { layoutGraph } from "../../layout/graph.ts";
import { FontSize, LINE_HEIGHT, measureLines, TextMeasure } from "../../measure.ts";
import { type Box, edgeLine, el, type Point, polygon, textBlock } from "../../svg.ts";
import type { DrawContext } from "../types.ts";
import type { FlowEdge, FlowNode, Flowchart, Shape } from "./parse.ts";

const PAD_X = 16;
const PAD_Y = 10;

/** The node's outer size for its label size, by shape. */
const sizeOf = (shape: Shape, text: { width: number; height: number }) => {
	const w = text.width + 2 * PAD_X;
	const h = Math.max(text.height + 2 * PAD_Y, FontSize.label * LINE_HEIGHT + 2 * PAD_Y);
	switch (shape) {
		case "circle":
		case "double-circle": {
			const d =
				Math.max(text.width, text.height) + 2 * PAD_Y + (shape === "double-circle" ? 10 : 0);
			return { width: d, height: d };
		}
		case "diamond": {
			const s = text.width + text.height + 2 * PAD_Y;
			return { width: s, height: s };
		}
		case "hexagon":
			return { width: w + h / 2, height: h };
		case "parallelogram":
		case "parallelogram-alt":
		case "trapezoid":
		case "trapezoid-alt":
			return { width: w + h, height: h };
		case "flag":
			return { width: w + h / 4, height: h };
		case "subroutine":
			return { width: w + 16, height: h };
		case "cylinder":
			return { width: w, height: h + 16 };
		default:
			return { width: w, height: h };
	}
};

const shapeSvg = (shape: Shape, b: Box) => {
	const { x, y, width: w, height: h } = b;
	const cls = `diagram-shape diagram-shape-${shape}`;
	const cx = x + w / 2;
	const cy = y + h / 2;
	switch (shape) {
		case "rect":
		case "round":
			return el("rect", { class: cls, x, y, width: w, height: h });
		case "stadium":
			return el("rect", { class: cls, x, y, width: w, height: h, rx: h / 2 });
		case "subroutine":
			return (
				el("rect", { class: cls, x, y, width: w, height: h }) +
				el("path", {
					class: "diagram-shape-line",
					d: `M${x + 8} ${y}V${y + h}M${x + w - 8} ${y}V${y + h}`,
				})
			);
		case "circle":
			return el("circle", { class: cls, cx, cy, r: w / 2 });
		case "double-circle":
			return (
				el("circle", { class: cls, cx, cy, r: w / 2 }) +
				el("circle", { class: cls, cx, cy, r: w / 2 - 5 })
			);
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
		case "parallelogram":
		case "parallelogram-alt":
		case "trapezoid":
		case "trapezoid-alt": {
			const s = h / 2;
			const [tl, tr, br, bl] =
				shape === "parallelogram"
					? [s, 0, -s, 0]
					: shape === "parallelogram-alt"
						? [0, -s, 0, s]
						: shape === "trapezoid"
							? [s, -s, 0, 0]
							: [0, 0, -s, s];
			return el("path", {
				class: cls,
				d: polygon([
					{ x: x + tl, y },
					{ x: x + w + tr, y },
					{ x: x + w + br, y: y + h },
					{ x: x + bl, y: y + h },
				]),
			});
		}
		case "flag":
			return el("path", {
				class: cls,
				d: polygon([
					{ x, y },
					{ x: x + w, y },
					{ x: x + w, y: y + h },
					{ x, y: y + h },
					{ x: x + h / 4, y: cy },
				]),
			});
		case "cylinder": {
			const ry = 8;
			const rx = w / 2;
			return (
				el("path", {
					class: cls,
					d: `M${x} ${y + ry}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + h - ry}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}Z`,
				}) +
				el("path", {
					class: "diagram-shape-line",
					d: `M${x} ${y + ry}A${rx} ${ry} 0 0 0 ${x + w} ${y + ry}`,
				})
			);
		}
	}
};

/** Moves an edge's end from the node's box onto its drawn outline, for shapes that aren't boxes. */
const clip = (shape: "circle" | "double-circle" | "diamond", b: Box, from: Point): Point => {
	const c = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
	const dx = from.x - c.x;
	const dy = from.y - c.y;
	if (dx === 0 && dy === 0) return c;
	if (shape === "circle" || shape === "double-circle") {
		const r = b.width / 2;
		const len = Math.hypot(dx, dy);
		return { x: c.x + (dx / len) * r, y: c.y + (dy / len) * r };
	}
	const t = 1 / (Math.abs(dx) / (b.width / 2) + Math.abs(dy) / (b.height / 2));
	return { x: c.x + dx * t, y: c.y + dy * t };
};

const clipped = (shape: Shape, b: Box, end: Point, toward: Point) =>
	shape === "circle" || shape === "double-circle" || shape === "diamond"
		? clip(shape, b, toward)
		: end;

export const draw = Effect.fn("flowchart.draw")(function* (chart: Flowchart, ctx: DrawContext) {
	const measure = yield* TextMeasure;
	const nodeById = new Map(chart.nodes.map((n) => [n.id, n]));
	const subgraphIds = new Set(chart.subgraphs.map((s) => s.id));

	// Edges to a subgraph connect to its first node.
	const firstIn = (id: string): string | undefined => {
		const direct = chart.nodes.find((n) => n.parent === id);
		if (direct) return direct.id;
		for (const s of chart.subgraphs)
			if (s.parent === id) {
				const inner = firstIn(s.id);
				if (inner) return inner;
			}
		return undefined;
	};
	const endpoint = (id: string) => (subgraphIds.has(id) ? firstIn(id) : id);

	const labels = new Map(
		chart.nodes.map((n) => [n.id, measureLines(measure, n.label, FontSize.label)]),
	);
	const sizes = new Map(chart.nodes.map((n) => [n.id, sizeOf(n.shape, labels.get(n.id)!)]));
	const edges = chart.edges.flatMap((e, i) => {
		const from = endpoint(e.from);
		const to = endpoint(e.to);
		if (!from || !to) return [];
		return [{ edge: e, id: `e${i}`, from, to }];
	});
	const edgeLabels = new Map(
		edges
			.filter((e) => e.edge.label)
			.map((e) => [e.id, measureLines(measure, e.edge.label, FontSize.small)]),
	);

	const layout = layoutGraph({
		edgeStyle: ctx.edgeStyle,
		direction: chart.direction,
		nodes: chart.nodes.map((n) => ({ id: n.id, ...sizes.get(n.id)!, parent: n.parent })),
		clusters: chart.subgraphs.map((s) => ({
			id: s.id,
			parent: s.parent,
			title: s.label
				? {
						width: measureLines(measure, s.label, FontSize.small, true).width,
						height: FontSize.small * LINE_HEIGHT + 8,
					}
				: { width: 0, height: 0 },
		})),
		edges: edges.map((e) => {
			const l = edgeLabels.get(e.id);
			return {
				id: e.id,
				from: e.from,
				to: e.to,
				minlen: 1 + e.edge.length,
				label: l ? { width: l.width + 8, height: l.height + 4 } : undefined,
			};
		}),
	});

	const clusters = chart.subgraphs.map((s) => {
		const b = layout.clusters.get(s.id)!;
		return el(
			"g",
			{ class: "diagram-cluster" },
			el("rect", {
				class: "diagram-cluster-box",
				x: b.x,
				y: b.y,
				width: b.width,
				height: b.height,
			}),
			s.label
				? textBlock(
						s.label,
						{ x: b.x + b.width / 2, y: b.y + 8 + (FontSize.small * LINE_HEIGHT) / 2 },
						FontSize.small,
						"diagram-cluster-title",
					)
				: "",
		);
	});

	const edgeSvg = edges.map(({ edge, id, from, to }) => {
		const route = layout.edges.get(id)!;
		const pts = [...route.points];
		const a = nodeById.get(from)!;
		const b = nodeById.get(to)!;
		if (pts.length >= 2) {
			pts[0] = clipped(a.shape, layout.nodes.get(from)!, pts[0]!, pts[1]!);
			pts[pts.length - 1] = clipped(b.shape, layout.nodes.get(to)!, pts.at(-1)!, pts.at(-2)!);
		}
		return drawEdge(edge, pts, route.label, edgeLabels.get(id), ctx);
	});

	const nodeSvg = chart.nodes.map((n: FlowNode) => {
		const b = layout.nodes.get(n.id)!;
		return el(
			"g",
			{ class: `diagram-node diagram-node-${n.shape}` },
			shapeSvg(n.shape, b),
			textBlock(
				n.label,
				{ x: b.x + b.width / 2, y: b.y + b.height / 2 },
				FontSize.label,
				"diagram-label",
			),
		);
	});

	return frame({
		type: "flowchart",
		title: chart.title,
		width: layout.width,
		height: layout.height,
		defs: markers(ctx.id),
		body: [...clusters, ...edgeSvg, ...nodeSvg].join(""),
	});
});

const drawEdge = (
	e: FlowEdge,
	points: ReadonlyArray<Point>,
	at: Point | undefined,
	size: { width: number; height: number } | undefined,
	ctx: DrawContext,
) => {
	if (e.stroke === "invisible") return "";
	const marker = (head: FlowEdge["end"]) =>
		head === "none" ? undefined : `url(#${ctx.id}-${head})`;
	const path = el("path", {
		class: `diagram-edge diagram-edge-${e.stroke}`,
		d: edgeLine(points, ctx.edgeStyle),
		"marker-start": marker(e.start),
		"marker-end": marker(e.end),
	});
	if (!e.label || !at || !size) return path;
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
};
