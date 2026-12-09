import { describe, expect, it } from "vitest";

import { draw, errorOf, parseWith } from "../../../test/helpers.ts";
import { xychart } from "./index.ts";

const parse = (source: string) => parseWith(xychart, source);

describe("xychart", () => {
	it("reads the title, axes and series", () => {
		const chart = parse(`xychart-beta
			title "Sales Revenue"
			x-axis Month [jan, "feb, early", mar]
			y-axis "Revenue (in $)" 4000 --> 11000
			bar [5000, 6000, 7500]
			line "Trend" [5000, 6000.5, -7500]`);
		expect(chart.title).toBe("Sales Revenue");
		expect(chart.horizontal).toBe(false);
		expect([chart.xTitle, chart.yTitle, chart.min, chart.max]).toEqual([
			"Month",
			"Revenue (in $)",
			4000,
			11000,
		]);
		expect(chart.categories).toEqual(["jan", "feb, early", "mar"]);
		expect(chart.series.map((s) => [s.kind, s.name, s.values])).toEqual([
			["bar", "", [5000, 6000, 7500]],
			["line", "Trend", [5000, 6000.5, -7500]],
		]);
	});

	it("numbers the categories from a numeric x-axis, or from 1", () => {
		expect(parse("xychart-beta\nx-axis 0 --> 10\nbar [1, 2, 3]").categories).toEqual([
			"0",
			"5",
			"10",
		]);
		const chart = parse("xychart horizontal\nline [1, 2]");
		expect(chart.categories).toEqual(["1", "2"]);
		expect(chart.horizontal).toBe(true);
		expect(chart.min).toBeUndefined();
	});

	it("ignores accessibility lines and init directives", () => {
		const chart = parse(`%%{init: {"xyChart": {"width": 900}}}%%
			xychart-beta
			accTitle: Revenue
			bar [1]`);
		expect(chart.series).toHaveLength(1);
	});

	it("names the line and column of an error", () => {
		expect(errorOf(xychart, "xychart-beta\nbar [1, two, 3]")).toEqual({
			line: 2,
			column: 9,
			message: 'Expected a number, found "two"',
		});
		expect(errorOf(xychart, "xychart-beta\ny-axis Revenue 10 --> 5")).toEqual({
			line: 2,
			column: 16,
			message: 'Expected a range such as 0 --> 100, found "10 --> 5"',
		});
		expect(errorOf(xychart, "xychart-beta\nx-axis [a, b]\nbar [1, 2]\nline [1]")).toEqual({
			line: 4,
			column: 1,
			message: "This line has 1 values but the x-axis has 2 categories",
		});
		expect(errorOf(xychart, "xychart-beta\npie [1]").line).toBe(2);
		expect(errorOf(xychart, "xychart-beta").message).toBe(
			"An xychart needs at least one bar or line",
		);
	});

	it("draws classes only, with no inline colours", () => {
		const svg = draw(`xychart-beta
			x-axis [a, b]
			bar "Sales" [3, 5]
			line "Plan" [4, 4]`);
		expect(svg).toMatch(/^<svg [^>]*class="diagram diagram-xychart"/);
		expect(svg).toContain('class="diagram-xy-bar diagram-hue-1"');
		expect(svg).toContain('class="diagram-xy-line diagram-hue-2"');
		expect(svg).toContain(">Plan<");
		expect(svg).not.toMatch(/\b(fill|stroke|style)=/);
	});

	it("draws horizontal bars", () => {
		expect(draw("xychart-beta horizontal\nbar [-1, 2]")).toContain("diagram-xy-bar");
	});
});
