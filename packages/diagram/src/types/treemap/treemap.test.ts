import { describe, expect, it } from "vitest";

import { draw, errorOf, parseWith } from "../../../test/helpers.ts";
import { treemap } from "./index.ts";

const parse = (source: string) => parseWith(treemap, source);

describe("treemap", () => {
	it("nests items by indentation", () => {
		const chart = parse(`treemap-beta
"Section 1"
    "Leaf 1.1": 12
    "Section 1.2":::warm
      "Leaf 1.2.1": 12.5
"Section 2"
    "Leaf 2.1": 20 :::cool
classDef warm fill:#f96`);
		expect(chart.items.map((i) => [i.label, i.value, i.parent])).toEqual([
			["Section 1", undefined, -1],
			["Leaf 1.1", 12, 0],
			["Section 1.2", undefined, 0],
			["Leaf 1.2.1", 12.5, 2],
			["Section 2", undefined, -1],
			["Leaf 2.1", 20, 4],
		]);
	});

	it("names the line and column of an error", () => {
		expect(errorOf(treemap, 'treemap-beta\n"A": ten')).toEqual({
			line: 2,
			column: 6,
			message: 'Expected a number of zero or more, found "ten"',
		});
		expect(errorOf(treemap, 'treemap-beta\n"A": 1\n  "B": 2')).toEqual({
			line: 3,
			column: 3,
			message: '"A" has a value, so it cannot hold other items',
		});
		expect(errorOf(treemap, "treemap-beta\nA: 1").line).toBe(2);
		expect(errorOf(treemap, 'treemap-beta\n"A"').message).toBe(
			"A treemap needs at least one item with a value",
		);
	});

	it("draws classes only, giving each top-level section's subtree its hue", () => {
		const svg = draw('treemap-beta\n"A"\n  "A1": 3\n  "A2": 1\n"B": 2');
		expect(svg).toMatch(/^<svg [^>]*class="diagram diagram-treemap"/);
		expect(svg.match(/diagram-treemap-leaf-box diagram-hue-1/g)).toHaveLength(2);
		expect(svg).toContain("diagram-treemap-leaf-box diagram-hue-2");
		expect(svg).not.toMatch(/\b(fill|stroke|style)=/);
	});
});
