import { describe, expect, it } from "vitest";

import { draw, errorOf, parseWith } from "../../../test/helpers.ts";
import { quadrant } from "./index.ts";

const parse = (source: string) => parseWith(quadrant, source);

describe("quadrantChart", () => {
	it("reads the title, axes, quadrant labels and points", () => {
		const chart = parse(`quadrantChart
			title Reach and engagement
			x-axis Low Reach --> High Reach
			y-axis Low Engagement
			quadrant-1 Expand
			quadrant-3 Re-evaluate
			Campaign A: [0.3, 0.6]
			"Campaign: B": [1, 0]`);
		expect(chart.title).toBe("Reach and engagement");
		expect([chart.x.low, chart.x.high, chart.y.low, chart.y.high]).toEqual([
			"Low Reach",
			"High Reach",
			"Low Engagement",
			"",
		]);
		expect(chart.quadrants).toEqual(["Expand", "", "Re-evaluate", ""]);
		expect(chart.points.map((p) => [p.label, p.x, p.y])).toEqual([
			["Campaign A", 0.3, 0.6],
			["Campaign: B", 1, 0],
		]);
	});

	it("ignores point styling, classDef and accessibility lines", () => {
		const chart = parse(`quadrantChart
			accTitle: Campaigns
			classDef hot color: #f00
			A:::hot: [0.1, 0.2] radius: 10, color: #ff3300`);
		expect(chart.points.map((p) => [p.label, p.x])).toEqual([["A", 0.1]]);
	});

	it("names the line and column of an error", () => {
		expect(errorOf(quadrant, "quadrantChart\nA: [0.5, 1.5]")).toEqual({
			line: 2,
			column: 10,
			message: 'Expected a number from 0 to 1, found "1.5"',
		});
		expect(errorOf(quadrant, "quadrantChart\nA: [0.5]").message).toBe(
			"A point needs two coordinates, [x, y]",
		);
		expect(errorOf(quadrant, "quadrantChart\nquadrant-5 Nope").line).toBe(2);
		expect(errorOf(quadrant, "quadrantChart LR").line).toBe(1);
	});

	it("draws classes only, with no inline colours", () => {
		const svg = draw(`quadrantChart
			x-axis Left --> Right
			y-axis Up
			quadrant-2 Wins
			A: [0.2, 0.8]`);
		expect(svg).toMatch(/^<svg [^>]*class="diagram diagram-quadrant"/);
		expect(svg).toContain('class="diagram-quadrant-box diagram-quadrant-2"');
		expect(svg).toContain('class="diagram-quadrant-dot"');
		expect(svg).toContain(">Wins<");
		expect(svg).toContain(">Right<");
		expect(svg).not.toMatch(/\b(fill|stroke|style)=/);
	});
});
