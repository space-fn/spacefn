import { describe, expect, it } from "vitest";

import { draw, errorOf, parseWith } from "../../../test/helpers.ts";
import { sankey } from "./index.ts";

const parse = (source: string) => parseWith(sankey, source);

describe("sankey", () => {
	it("reads CSV rows, naming each node once", () => {
		const chart = parse(`sankey-beta
			Agricultural 'waste',Bio-conversion,124.729
			"Bio-conversion","Liquid, ""fuel""",0.597
			Bio-conversion,Losses,26.862`);
		expect(chart.nodes).toEqual([
			"Agricultural 'waste'",
			"Bio-conversion",
			'Liquid, "fuel"',
			"Losses",
		]);
		expect(chart.links.map((l) => [l.source, l.target, l.value])).toEqual([
			[0, 1, 124.729],
			[1, 2, 0.597],
			[1, 3, 26.862],
		]);
	});

	it("names the line and column of an error", () => {
		expect(errorOf(sankey, "sankey-beta\nA,B,lots")).toEqual({
			line: 2,
			column: 5,
			message: 'Expected a number above zero, found "lots"',
		});
		expect(errorOf(sankey, "sankey-beta\nA,B").message).toBe(
			"Expected a row such as Source,Target,42",
		);
		expect(errorOf(sankey, "sankey-beta\nA,B,1\nB,C,1\nC,A,1")).toEqual({
			line: 4,
			column: 1,
			message: 'This row closes a loop back to "C"',
		});
		expect(errorOf(sankey, "sankey-beta").message).toBe("A sankey needs at least one row");
	});

	it("draws classes only, with no inline colours", () => {
		const svg = draw("sankey-beta\nA,B,10\nA,C,5\nB,C,10");
		expect(svg).toMatch(/^<svg [^>]*class="diagram diagram-sankey"/);
		expect(svg).toContain('class="diagram-sankey-link diagram-hue-1"');
		expect(svg).toContain(">C 15<");
		expect(svg).not.toMatch(/\b(fill|stroke|style)=/);
	});
});
