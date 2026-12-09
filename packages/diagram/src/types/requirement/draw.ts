import { Effect } from "effect";

import { edgeLabel, edgePath, labelSize } from "../../edges.ts";
import { frame } from "../../frame.ts";
import { GraphMarker, graphMarkers, markerId } from "../../graph-markers.ts";
import { layoutGraph } from "../../layout/graph.ts";
import { TextMeasure } from "../../measure.ts";
import { drawRecord, measureRecord, type RecordSpec } from "../../record.ts";
import { el } from "../../svg.ts";
import type { DrawContext } from "../types.ts";
import type { Element, Requirement, RequirementDiagram, RequirementKind } from "./parse.ts";

const KICKER: Record<RequirementKind, string> = {
	requirement: "«Requirement»",
	functionalRequirement: "«Functional Requirement»",
	interfaceRequirement: "«Interface Requirement»",
	performanceRequirement: "«Performance Requirement»",
	physicalRequirement: "«Physical Requirement»",
	designConstraint: "«Design Constraint»",
};

const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const rows = (fields: ReadonlyArray<readonly [string, string | undefined]>) =>
	fields.flatMap(([key, value]) => (value ? [{ cells: [key, value] }] : []));

const requirementSpec = (r: Requirement): RecordSpec => ({
	kicker: KICKER[r.kind],
	title: r.name,
	sections: [
		rows([
			["Id", r.id],
			["Text", r.text],
			["Risk", r.risk && title(r.risk)],
			["Verify", r.verifyMethod && title(r.verifyMethod)],
		]),
	],
});

const elementSpec = (e: Element): RecordSpec => ({
	kicker: "«Element»",
	title: e.name,
	sections: [
		rows([
			["Type", e.type],
			["Doc", e.docRef],
		]),
	],
});

export const draw = Effect.fn("requirement.draw")(function* (
	diagram: RequirementDiagram,
	ctx: DrawContext,
) {
	const measure = yield* TextMeasure;
	const nodes = [
		...diagram.requirements.map((r) => ({
			id: r.name,
			spec: requirementSpec(r),
			className: "diagram-requirement",
		})),
		...diagram.elements.map((e) => ({
			id: e.name,
			spec: elementSpec(e),
			className: "diagram-element",
		})),
	].map((n) => ({ ...n, layout: measureRecord(measure, n.spec) }));
	const labels = diagram.links.map((l) => labelSize(measure, `«${l.kind}»`));

	const layout = layoutGraph({
		edgeStyle: ctx.edgeStyle,
		direction: diagram.direction,
		nodes: nodes.map((n) => ({ id: n.id, width: n.layout.width, height: n.layout.height })),
		edges: diagram.links.map((l, i) => ({ id: `l${i}`, from: l.from, to: l.to, label: labels[i] })),
		nodeGap: 50,
		rankGap: 70,
	});

	const kinds = new Set<GraphMarker>();
	const links = diagram.links.map((l, i) => {
		const route = layout.edges.get(`l${i}`)!;
		const contains = l.kind === "contains";
		const marker = contains ? GraphMarker.containment : GraphMarker.arrow;
		kinds.add(marker);
		return el(
			"g",
			{ class: `diagram-link diagram-link-${l.kind}` },
			contains
				? edgePath(route.points, ctx.edgeStyle, "", markerId(ctx.id, marker))
				: edgePath(
						route.points,
						ctx.edgeStyle,
						"diagram-edge-dotted",
						undefined,
						markerId(ctx.id, marker),
					),
			route.label ? edgeLabel(`«${l.kind}»`, route.label, labels[i]!) : "",
		);
	});
	const records = nodes.map((n, i) =>
		drawRecord(n.spec, n.layout, layout.nodes.get(n.id)!, `${ctx.id}-clip${i}`, n.className),
	);

	return frame({
		type: "requirement",
		title: diagram.title,
		width: layout.width,
		height: layout.height,
		defs: graphMarkers(ctx.id, [...kinds]),
		body: [...links, ...records].join(""),
	});
});
