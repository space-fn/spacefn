import { describe, expect, it } from "vitest";

import { draw, errorOf, parseWith } from "../../../test/helpers.ts";
import { pie } from "./index.ts";

const parse = (source: string) => parseWith(pie, source);

describe("pie", () => {
	it("reads slices, showData and the title", () => {
		const chart = parse(`pie showData
			title Pets
			"Dogs" : 386
			'Cats' : 85.5
			"Rats":15`);
		expect(chart.title).toBe("Pets");
		expect(chart.showData).toBe(true);
		expect(chart.slices.map((s) => [s.label, s.value])).toEqual([
			["Dogs", 386],
			["Cats", 85.5],
			["Rats", 15],
		]);
	});

	it("reads a title on the header line or in front matter", () => {
		expect(parse('pie title Pets\n"A" : 1').title).toBe("Pets");
		expect(parse('---\ntitle: Front\n---\npie\n"A" : 1').title).toBe("Front");
		expect(parse('pie\n"A" : 1').showData).toBe(false);
	});

	it("ignores accessibility lines and comments", () => {
		const chart = parse(`%%{init: {"theme":"dark"}}%%
			pie
			accTitle: Pets
			accDescr: Pets people own
			"A" : 1 %% trailing`);
		expect(chart.slices).toHaveLength(1);
	});

	it("names the line and column of an error", () => {
		expect(errorOf(pie, 'pie\n"A" : 1\n"B" : lots')).toEqual({
			line: 3,
			column: 7,
			message: 'Expected a number of zero or more, found "lots"',
		});
		expect(errorOf(pie, 'pie\n"A" : -1').column).toBe(7);
		expect(errorOf(pie, "pie\nA : 1").message).toBe('Expected a slice such as "Label" : 42');
		expect(errorOf(pie, "pie").message).toBe("A pie needs at least one slice");
		expect(errorOf(pie, 'pie chart\n"A" : 1').line).toBe(1);
	});

	it("draws classes only, with no inline colours", () => {
		const svg = draw('pie showData\n"A" : 3\n"B" : 1');
		expect(svg).toMatch(/^<svg [^>]*class="diagram diagram-pie"/);
		expect(svg).toContain('class="diagram-pie-wedge diagram-hue-1"');
		expect(svg).toContain('class="diagram-legend-swatch diagram-hue-2"');
		expect(svg).toContain(">75%<");
		expect(svg).toContain(">A [3]<");
		expect(svg).not.toMatch(/\b(fill|stroke|style)=/);
	});

	it("draws a single slice as a full circle", () => {
		expect(draw('pie\n"All" : 1')).toContain(">100%<");
	});
});
