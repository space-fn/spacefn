import { describe, expect, it } from "vitest";

import { draw, errorOf, parseWith } from "../../../test/helpers.ts";
import { radar } from "./index.ts";

const parse = (source: string) => parseWith(radar, source);

describe("radar", () => {
	it("reads axes, curves by position or by axis, and options", () => {
		const chart = parse(`radar-beta
			title Grades
			axis m["Math"], s["Science"]
			axis e
			curve a["Alice"]{85, 90, 80}, b{ e: 1, m: 2, s: 3 }
			max 100
			min 10
			ticks 4
			graticule polygon
			showLegend false`);
		expect(chart.title).toBe("Grades");
		expect(chart.axes.map((a) => [a.id, a.label])).toEqual([
			["m", "Math"],
			["s", "Science"],
			["e", "e"],
		]);
		expect(chart.curves.map((c) => [c.label, c.values])).toEqual([
			["Alice", [85, 90, 80]],
			["b", [2, 3, 1]],
		]);
		expect([chart.max, chart.min, chart.ticks, chart.graticule, chart.showLegend]).toEqual([
			100,
			10,
			4,
			"polygon",
			false,
		]);
	});

	it("names the line and column of an error", () => {
		expect(errorOf(radar, "radar-beta\naxis a, b\ncurve c{1, x}")).toEqual({
			line: 3,
			column: 12,
			message: 'Expected a number, found "x"',
		});
		expect(errorOf(radar, "radar-beta\naxis a, b\ncurve c{1}")).toEqual({
			line: 3,
			column: 7,
			message: 'The curve "c" has 1 values but there are 2 axes',
		});
		expect(errorOf(radar, "radar-beta\naxis a, b\ncurve c{a: 1, z: 2}")).toEqual({
			line: 3,
			column: 15,
			message: 'There is no axis "z"',
		});
		expect(errorOf(radar, "radar-beta\ncurve c{1}").message).toBe(
			"Declare the axes before the curves",
		);
		expect(errorOf(radar, "radar-beta\naxis a\nbars").line).toBe(3);
		expect(errorOf(radar, "radar-beta\naxis a").message).toBe("A radar needs at least one curve");
	});

	it("draws classes only, with a legend", () => {
		const svg = draw('radar-beta\naxis a, b, c\ncurve x["Ex"]{1, 2, 3}\ngraticule polygon');
		expect(svg).toMatch(/^<svg [^>]*class="diagram diagram-radar"/);
		expect(svg).toContain('class="diagram-radar-curve diagram-hue-1"');
		expect(svg).toContain(">Ex<");
		expect(svg).not.toMatch(/\b(fill|stroke|style)=/);
	});
});
