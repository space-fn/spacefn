import { describe, expect, it } from "vitest";

import { draw } from "../../test/helpers.ts";
import { scan } from "../source.ts";
import { orthogonal } from "./orthogonal.ts";

const box = (x: number, y: number) => ({ x, y, width: 40, height: 20 });
const isOrthogonal = (pts: ReadonlyArray<{ x: number; y: number }>) =>
	pts.slice(1).every((p, i) => p.x === pts[i]!.x || p.y === pts[i]!.y);

describe("orthogonal", () => {
	it("leaves the facing sides' middles with one cross run", () => {
		const r = orthogonal(
			[
				{ x: 30, y: 20 },
				{ x: 60, y: 50 },
				{ x: 90, y: 80 },
			],
			box(0, 0),
			box(80, 80),
			true,
			undefined,
		);
		expect(r.points).toEqual([
			{ x: 20, y: 20 },
			{ x: 20, y: 50 },
			{ x: 100, y: 50 },
			{ x: 100, y: 80 },
		]);
	});

	it("runs upward for edges that point back", () => {
		const r = orthogonal(
			[
				{ x: 20, y: 80 },
				{ x: 20, y: 20 },
			],
			box(0, 80),
			box(0, 0),
			true,
			undefined,
		);
		expect(r.points).toEqual([
			{ x: 20, y: 80 },
			{ x: 20, y: 20 },
		]);
	});

	it("keeps a one-rank edge's label on its cross run", () => {
		const r = orthogonal(
			[
				{ x: 20, y: 20 },
				{ x: 200, y: 60 },
				{ x: 100, y: 100 },
			],
			box(0, 0),
			box(80, 100),
			true,
			{ x: 200, y: 60 },
		);
		expect(r.label).toEqual({ x: 100, y: 60 });
		expect(r.points.some((p) => p.y === 60)).toBe(true);
	});

	it("keeps dagre's route for boxes on one rank", () => {
		const pts = [
			{ x: 40, y: 10 },
			{ x: 80, y: 10 },
		];
		expect(orthogonal(pts, box(0, 0), box(80, 0), true, undefined).points).toBe(pts);
	});

	it("turns halfway between waypoints on long routes", () => {
		const r = orthogonal(
			[
				{ x: 20, y: 20 },
				{ x: 20, y: 60 },
				{ x: 140, y: 120 },
				{ x: 140, y: 180 },
			],
			box(0, 0),
			box(120, 180),
			true,
			undefined,
		);
		expect(isOrthogonal(r.points)).toBe(true);
		expect(r.points[0]).toEqual({ x: 20, y: 20 });
		expect(r.points.at(-1)).toEqual({ x: 140, y: 180 });
	});

	it("swaps axes for left-to-right layouts", () => {
		const r = orthogonal(
			[
				{ x: 40, y: 10 },
				{ x: 100, y: 50 },
			],
			box(0, 0),
			box(100, 40),
			false,
			undefined,
		);
		expect(r.points).toEqual([
			{ x: 40, y: 10 },
			{ x: 70, y: 10 },
			{ x: 70, y: 50 },
			{ x: 100, y: 50 },
		]);
	});
});

describe("edge style", () => {
	it("defaults to smoothstep and reads config.flowchart.curve", () => {
		expect(scan("flowchart\nA").edgeStyle).toBe("smoothstep");
		const curved = "---\nconfig:\n  flowchart:\n    curve: basis\n---\nflowchart\nA";
		expect(scan(curved).edgeStyle).toBe("bezier");
		expect(scan(curved.replace("basis", "linear")).edgeStyle).toBe("smoothstep");
	});

	it("draws smoothstep edges with straight runs and bezier edges with curves", () => {
		const path = (svg: string) => /class="diagram-edge[^"]*" d="([^"]+)"/.exec(svg)![1]!;
		const src = "flowchart TB\nA --> B\nA --> C";
		expect(path(draw(src))).not.toContain("C");
		expect(path(draw(`---\nconfig:\n  flowchart:\n    curve: basis\n---\n${src}`))).toContain("C");
	});
});
