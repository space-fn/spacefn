import { Effect } from "effect";

import { clipTo, edgeLabel, edgePath, labelSize } from "../../edges.ts";
import { frame } from "../../frame.ts";
import { GraphMarker, graphMarkers, markerId } from "../../graph-markers.ts";
import { layoutGraph } from "../../layout/graph.ts";
import { FontSize, LINE_HEIGHT, measureLines, TextMeasure } from "../../measure.ts";
import { type Box, el, type Point, polygon, textBlock } from "../../svg.ts";
import type { DrawContext } from "../types.ts";
import type { State, StateDiagram } from "./parse.ts";

const PAD_X = 16;
const PAD_Y = 10;
const NOTE_PAD = 10;
const BAR = { long: 72, short: 8 };

const outline = (s: State): "circle" | "diamond" | undefined =>
	s.kind === "start" || s.kind === "end" ? "circle" : s.kind === "choice" ? "diamond" : undefined;

export const draw = Effect.fn("state.draw")(function* (diagram: StateDiagram, ctx: DrawContext) {
	const measure = yield* TextMeasure;
	const byId = new Map(diagram.states.map((s) => [s.id, s]));
	const vertical = diagram.direction === "TB" || diagram.direction === "BT";

	// A transition to or from a composite state attaches to its start or end, else its first state.
	const inner = (id: string, kind: "start" | "end"): string => {
		const s = byId.get(id);
		if (!s?.composite) return id;
		const children = diagram.states.filter((c) => c.parent === id);
		const pick =
			children.find((c) => c.kind === kind) ?? children.find((c) => !c.composite) ?? children[0];
		return pick ? inner(pick.id, kind) : id;
	};
	const leaves = diagram.states.filter((s) => !s.composite);

	const size = (s: State) => {
		switch (s.kind) {
			case "start":
				return { width: 16, height: 16 };
			case "end":
				return { width: 20, height: 20 };
			case "choice":
				return { width: 30, height: 30 };
			case "fork":
			case "join":
				return vertical
					? { width: BAR.long, height: BAR.short }
					: { width: BAR.short, height: BAR.long };
			case "state": {
				const name = measureLines(measure, s.label, FontSize.label, true);
				const desc = s.description.length
					? measureLines(measure, s.description.join("\n"), FontSize.small)
					: undefined;
				return {
					width: Math.max(name.width, desc?.width ?? 0) + 2 * PAD_X,
					height: name.height + 2 * PAD_Y + (desc ? desc.height + PAD_Y : 0),
				};
			}
		}
	};
	const sizes = new Map(leaves.map((s) => [s.id, size(s)]));
	const notes = diagram.notes.map((n, i) => {
		const t = measureLines(measure, n.text, FontSize.small);
		return {
			note: n,
			id: `note${i}`,
			width: t.width + 2 * NOTE_PAD,
			height: t.height + 2 * NOTE_PAD,
		};
	});
	const edges = diagram.transitions.map((t, i) => ({
		t,
		id: `t${i}`,
		from: inner(t.from, "end"),
		to: inner(t.to, "start"),
		label: t.label ? labelSize(measure, t.label) : undefined,
	}));

	const layout = layoutGraph({
		edgeStyle: ctx.edgeStyle,
		direction: diagram.direction,
		nodes: [
			...leaves.map((s) => ({ id: s.id, ...sizes.get(s.id)!, parent: s.parent })),
			...notes.map((n) => ({
				id: n.id,
				width: n.width,
				height: n.height,
				parent: byId.get(n.note.for)?.parent,
			})),
		],
		clusters: diagram.states
			.filter((s) => s.composite)
			.map((s) => ({
				id: s.id,
				parent: s.parent,
				title: {
					width: measure.width(s.label, FontSize.small, true),
					height: FontSize.small * LINE_HEIGHT + 8,
				},
			})),
		edges: [
			...edges.map((e) => ({ id: e.id, from: e.from, to: e.to, label: e.label })),
			// From the state to its note, so the note never pushes its state down a rank.
			...notes.map((n) => ({ id: n.id, from: inner(n.note.for, "start"), to: n.id })),
		],
	});

	const clusters = diagram.states
		.filter((s) => s.composite)
		.map((s) => {
			const b = layout.clusters.get(s.id)!;
			return el(
				"g",
				{ class: "diagram-cluster diagram-composite" },
				el("rect", {
					class: "diagram-cluster-box",
					x: b.x,
					y: b.y,
					width: b.width,
					height: b.height,
				}),
				textBlock(
					s.label,
					{ x: b.x + b.width / 2, y: b.y + 8 + (FontSize.small * LINE_HEIGHT) / 2 },
					FontSize.small,
					"diagram-cluster-title",
				),
			);
		});

	const ends = (id: string, end: Point, toward: Point) => {
		const s = byId.get(id);
		const o = s && outline(s);
		return o ? clipTo(o, layout.nodes.get(id)!, toward) : end;
	};
	const arrow = markerId(ctx.id, GraphMarker.arrow);
	const transitions = edges.map((e) => {
		const route = layout.edges.get(e.id)!;
		const pts = [...route.points];
		if (pts.length >= 2) {
			pts[0] = ends(e.from, pts[0]!, pts[1]!);
			pts[pts.length - 1] = ends(e.to, pts.at(-1)!, pts.at(-2)!);
		}
		return el(
			"g",
			{ class: "diagram-transition" },
			edgePath(pts, ctx.edgeStyle, "", undefined, arrow),
			e.t.label && e.label && route.label ? edgeLabel(e.t.label, route.label, e.label) : "",
		);
	});

	const noteSvg = notes.map((n) => {
		const b = layout.nodes.get(n.id)!;
		return (
			edgePath(
				layout.edges.get(n.id)!.points,
				ctx.edgeStyle,
				"diagram-edge-dotted diagram-note-link",
			) +
			el(
				"g",
				{ class: "diagram-note" },
				el("rect", { class: "diagram-note-box", x: b.x, y: b.y, width: b.width, height: b.height }),
				textBlock(
					n.note.text,
					{ x: b.x + NOTE_PAD, y: b.y + b.height / 2 },
					FontSize.small,
					"diagram-note-text",
					"start",
				),
			)
		);
	});

	const stateSvg = leaves.map((s) =>
		el("g", { class: `diagram-node diagram-node-${s.kind}` }, shape(s, layout.nodes.get(s.id)!)),
	);

	return frame({
		type: "state",
		title: diagram.title,
		width: layout.width,
		height: layout.height,
		defs: graphMarkers(ctx.id, [GraphMarker.arrow]),
		body: [...clusters, ...transitions, ...noteSvg, ...stateSvg].join(""),
	});
});

const shape = (s: State, b: Box) => {
	const cx = b.x + b.width / 2;
	const cy = b.y + b.height / 2;
	switch (s.kind) {
		case "start":
			return el("circle", { class: "diagram-state-dot", cx, cy, r: b.width / 2 });
		case "end":
			return (
				el("circle", { class: "diagram-state-ring", cx, cy, r: b.width / 2 - 1 }) +
				el("circle", { class: "diagram-state-dot", cx, cy, r: b.width / 2 - 5 })
			);
		case "fork":
		case "join":
			return el("rect", {
				class: "diagram-state-bar",
				x: b.x,
				y: b.y,
				width: b.width,
				height: b.height,
			});
		case "choice":
			return el("path", {
				class: "diagram-shape",
				d: polygon([
					{ x: cx, y: b.y },
					{ x: b.x + b.width, y: cy },
					{ x: cx, y: b.y + b.height },
					{ x: b.x, y: cy },
				]),
			});
		case "state": {
			const box = el("rect", {
				class: "diagram-shape diagram-state-box",
				x: b.x,
				y: b.y,
				width: b.width,
				height: b.height,
			});
			if (!s.description.length)
				return box + textBlock(s.label, { x: cx, y: cy }, FontSize.label, "diagram-label");
			const nameHeight = s.label.split("\n").length * FontSize.label * LINE_HEIGHT + 2 * PAD_Y;
			const descHeight = b.height - nameHeight;
			return (
				box +
				textBlock(
					s.label,
					{ x: cx, y: b.y + nameHeight / 2 },
					FontSize.label,
					"diagram-label diagram-state-name",
				) +
				el("path", {
					class: "diagram-shape-line",
					d: `M${b.x} ${b.y + nameHeight}H${b.x + b.width}`,
				}) +
				textBlock(
					s.description.join("\n"),
					{ x: cx, y: b.y + nameHeight + descHeight / 2 },
					FontSize.small,
					"diagram-state-description",
				)
			);
		}
	}
};
