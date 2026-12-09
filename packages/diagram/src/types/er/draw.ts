import { Effect } from "effect";

import { edgeLabel, edgePath, labelSize } from "../../edges.ts";
import { frame } from "../../frame.ts";
import { GraphMarker, graphMarkers, markerId } from "../../graph-markers.ts";
import { layoutGraph } from "../../layout/graph.ts";
import { TextMeasure } from "../../measure.ts";
import { drawRecord, measureRecord, type RecordSpec } from "../../record.ts";
import { el } from "../../svg.ts";
import type { DrawContext } from "../types.ts";
import type { Cardinality, Entity, ErDiagram } from "./parse.ts";

const MARKER: Record<Cardinality, GraphMarker> = {
	"zero-one": GraphMarker.zeroOne,
	one: GraphMarker.one,
	"zero-many": GraphMarker.zeroMany,
	"one-many": GraphMarker.many,
};

const spec = (e: Entity): RecordSpec => ({
	title: e.label,
	sections: e.attributes.length
		? [
				e.attributes.map((a) => ({
					cells: [a.type, a.name, a.keys.join(", "), a.comment],
					...(a.keys.includes("PK") ? { className: "diagram-er-key" } : {}),
				})),
			]
		: [],
});

export const draw = Effect.fn("er.draw")(function* (diagram: ErDiagram, ctx: DrawContext) {
	const measure = yield* TextMeasure;
	const specs = new Map(diagram.entities.map((e) => [e.id, spec(e)]));
	const records = new Map(
		diagram.entities.map((e) => [e.id, measureRecord(measure, specs.get(e.id)!)]),
	);
	const labels = diagram.relationships.map((r) => labelSize(measure, r.label));

	const layout = layoutGraph({
		edgeStyle: ctx.edgeStyle,
		direction: diagram.direction,
		nodes: diagram.entities.map((e) => ({
			id: e.id,
			width: records.get(e.id)!.width,
			height: records.get(e.id)!.height,
		})),
		edges: diagram.relationships.map((r, i) => ({
			id: `r${i}`,
			from: r.from,
			to: r.to,
			label: labels[i],
		})),
		nodeGap: 60,
		rankGap: 70,
	});

	const used = new Set<GraphMarker>();
	const marker = (c: Cardinality) => {
		used.add(MARKER[c]);
		return markerId(ctx.id, MARKER[c]);
	};
	const relationships = diagram.relationships.map((r, i) => {
		const route = layout.edges.get(`r${i}`)!;
		return el(
			"g",
			{ class: "diagram-relationship" },
			edgePath(
				route.points,
				ctx.edgeStyle,
				r.identifying ? "" : "diagram-edge-dotted",
				marker(r.fromCardinality),
				marker(r.toCardinality),
			),
			route.label ? edgeLabel(r.label, route.label, labels[i]!) : "",
		);
	});
	const entities = diagram.entities.map((e, i) =>
		drawRecord(
			specs.get(e.id)!,
			records.get(e.id)!,
			layout.nodes.get(e.id)!,
			`${ctx.id}-clip${i}`,
			"diagram-entity",
		),
	);

	return frame({
		type: "er",
		title: diagram.title,
		width: layout.width,
		height: layout.height,
		defs: graphMarkers(ctx.id, [...used]),
		body: [...relationships, ...entities].join(""),
	});
});
