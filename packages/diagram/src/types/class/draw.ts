import { Effect } from "effect";

import { edgeLabel, edgePath, endLabel, labelSize } from "../../edges.ts";
import { frame } from "../../frame.ts";
import { GraphMarker, graphMarkers, markerId } from "../../graph-markers.ts";
import { layoutGraph } from "../../layout/graph.ts";
import { FontSize, LINE_HEIGHT, measureLines, TextMeasure } from "../../measure.ts";
import { drawRecord, measureRecord, type RecordSpec } from "../../record.ts";
import { el, textBlock } from "../../svg.ts";
import type { DrawContext } from "../types.ts";
import type { ClassDiagram, ClassNode, End, Member } from "./parse.ts";

const MARKER: Record<Exclude<End, "none">, GraphMarker> = {
	inheritance: GraphMarker.triangle,
	composition: GraphMarker.diamond,
	aggregation: GraphMarker.diamondOpen,
	arrow: GraphMarker.arrow,
};

const rows = (members: ReadonlyArray<Member>) =>
	members.map((m) => ({
		cells: [m.text],
		...(m.kind === "plain" ? {} : { className: `diagram-member-${m.kind}` }),
	}));

const spec = (c: ClassNode): RecordSpec => ({
	kicker: c.annotation ? `«${c.annotation}»` : undefined,
	title: c.label,
	sections: [rows(c.attributes), rows(c.methods)],
});

const NOTE_PAD = 10;

export const draw = Effect.fn("class.draw")(function* (diagram: ClassDiagram, ctx: DrawContext) {
	const measure = yield* TextMeasure;
	const specs = new Map(diagram.classes.map((c) => [c.id, spec(c)]));
	const records = new Map(
		diagram.classes.map((c) => [c.id, measureRecord(measure, specs.get(c.id)!)]),
	);
	const notes = diagram.notes.map((n, i) => {
		const s = measureLines(measure, n.text, FontSize.small);
		return {
			note: n,
			id: `note${i}`,
			width: s.width + 2 * NOTE_PAD,
			height: s.height + 2 * NOTE_PAD,
		};
	});
	const labels = new Map(
		diagram.relations.flatMap((r, i) =>
			r.label ? [[`r${i}`, labelSize(measure, r.label)] as const] : [],
		),
	);

	const layout = layoutGraph({
		edgeStyle: ctx.edgeStyle,
		direction: diagram.direction,
		nodes: [
			...diagram.classes.map((c) => ({
				id: c.id,
				width: records.get(c.id)!.width,
				height: records.get(c.id)!.height,
				parent: c.namespace,
			})),
			...notes.map((n) => ({ id: n.id, width: n.width, height: n.height })),
		],
		clusters: diagram.namespaces.map((id) => ({
			id,
			title: {
				width: measure.width(id, FontSize.small, true),
				height: FontSize.small * LINE_HEIGHT + 8,
			},
		})),
		edges: [
			...diagram.relations.map((r, i) => ({
				id: `r${i}`,
				from: r.from,
				to: r.to,
				label: labels.get(`r${i}`),
			})),
			...notes.flatMap((n) => (n.note.for ? [{ id: n.id, from: n.id, to: n.note.for }] : [])),
		],
		nodeGap: 50,
		rankGap: 60,
	});

	const clusters = diagram.namespaces.map((id) => {
		const b = layout.clusters.get(id)!;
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
			textBlock(
				id,
				{ x: b.x + b.width / 2, y: b.y + 8 + (FontSize.small * LINE_HEIGHT) / 2 },
				FontSize.small,
				"diagram-cluster-title",
			),
		);
	});

	const used = new Set<GraphMarker>();
	const marker = (end: End) => {
		if (end === "none") return undefined;
		used.add(MARKER[end]);
		return markerId(ctx.id, MARKER[end]);
	};
	const relations = diagram.relations.map((r, i) => {
		const route = layout.edges.get(`r${i}`)!;
		const size = labels.get(`r${i}`);
		return el(
			"g",
			{ class: "diagram-relation" },
			edgePath(
				route.points,
				ctx.edgeStyle,
				r.dashed ? "diagram-edge-dotted" : "",
				marker(r.fromEnd),
				marker(r.toEnd),
			),
			r.label && size && route.label ? edgeLabel(r.label, route.label, size) : "",
			endLabel(route.points, false, r.fromCardinality),
			endLabel(route.points, true, r.toCardinality),
		);
	});

	const noteSvg = notes.map((n) => {
		const b = layout.nodes.get(n.id)!;
		const link = n.note.for
			? edgePath(
					layout.edges.get(n.id)!.points,
					ctx.edgeStyle,
					"diagram-edge-dotted diagram-note-link",
				)
			: "";
		return (
			link +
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

	const classes = diagram.classes.map((c, i) =>
		drawRecord(
			specs.get(c.id)!,
			records.get(c.id)!,
			layout.nodes.get(c.id)!,
			`${ctx.id}-clip${i}`,
			"diagram-class",
		),
	);

	return frame({
		type: "class",
		title: diagram.title,
		width: layout.width,
		height: layout.height,
		defs: graphMarkers(ctx.id, [...used]),
		body: [...clusters, ...relations, ...noteSvg, ...classes].join(""),
	});
});
