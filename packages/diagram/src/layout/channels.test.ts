import { describe, expect, it } from "vitest";

import type { Point } from "../svg.ts";
import { type Direction, layoutGraph } from "./graph.ts";

const node = (id: string, width = 40, height = 30) => ({ id, width, height });

const layout = (
	direction: Direction,
	edges: ReadonlyArray<readonly [string, string]>,
	label?: { width: number; height: number },
) => {
	const ids = [...new Set(edges.flat())];
	return layoutGraph({
		edgeStyle: "smoothstep",
		direction,
		nodes: ids.map((id) => node(id)),
		edges: edges.map(([from, to], i) => ({ id: `e${i}`, from, to, label })),
	});
};

/** Each edge's runs across the rank axis, as the rank coordinate and the span across it. */
const crossRuns = (points: ReadonlyArray<Point>, vertical: boolean) =>
	points.slice(1).flatMap((q, i) => {
		const p = points[i]!;
		const [pa, qa, pc, qc] = vertical ? [p.y, q.y, p.x, q.x] : [p.x, q.x, p.y, q.y];
		return Math.abs(pa - qa) < 0.5 && Math.abs(pc - qc) > 0.5
			? [{ a: pa, lo: Math.min(pc, qc), hi: Math.max(pc, qc) }]
			: [];
	});

/** Pairs of runs from different edges that lie on one line and overlap. */
const shared = (
	edges: ReadonlyMap<string, { points: ReadonlyArray<Point> }>,
	vertical: boolean,
) => {
	const runs = [...edges].flatMap(([id, e]) =>
		crossRuns(e.points, vertical).map((r) => ({ id, ...r })),
	);
	return runs.flatMap((p, i) =>
		runs
			.slice(i + 1)
			.filter((q) => q.id !== p.id && Math.abs(q.a - p.a) < 0.5 && p.lo < q.hi && q.lo < p.hi),
	);
};

describe("edge lanes", () => {
	it("gives each edge fanning out of a box its own lane", () => {
		const r = layout("TB", [
			["A", "B"],
			["A", "C"],
			["A", "D"],
			["A", "E"],
		]);
		expect(shared(r.edges, true)).toEqual([]);
	});

	it("separates edges merging into a box", () => {
		const r = layout("TB", [
			["A", "D"],
			["B", "D"],
			["C", "D"],
			["A", "E"],
			["C", "E"],
		]);
		expect(shared(r.edges, true)).toEqual([]);
	});

	it("separates labelled edges and moves their labels along", () => {
		const r = layout(
			"TB",
			[
				["A", "B"],
				["A", "C"],
				["A", "D"],
				["A", "E"],
				["B", "F"],
				["C", "F"],
				["D", "F"],
			],
			{ width: 30, height: 14 },
		);
		expect(shared(r.edges, true)).toEqual([]);
		for (const e of r.edges.values()) {
			const runs = crossRuns(e.points, true);
			if (runs.length) expect(runs.some((run) => Math.abs(run.a - e.label!.y) < 0.5)).toBe(true);
		}
	});

	it("keeps lanes between the rows of boxes", () => {
		const r = layout("TB", [
			["A", "B"],
			["A", "C"],
			["A", "D"],
		]);
		const a = r.nodes.get("A")!;
		const b = r.nodes.get("B")!;
		for (const e of r.edges.values())
			for (const run of crossRuns(e.points, true)) {
				expect(run.a).toBeGreaterThan(a.y + a.height);
				expect(run.a).toBeLessThan(b.y);
			}
	});

	it("runs an edge straight when its lone end can line up with a spread one", () => {
		const r = layoutGraph({
			edgeStyle: "smoothstep",
			direction: "TB",
			nodes: [node("A", 120), node("B", 200), node("C")],
			edges: [
				{ id: "e0", from: "A", to: "B" },
				{ id: "e1", from: "A", to: "C" },
			],
		});
		expect(r.edges.get("e0")!.points).toHaveLength(2);
	});
});
