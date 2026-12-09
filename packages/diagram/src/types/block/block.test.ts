import { describe, expect, it } from "vitest";

import { draw, errorOf, parseWith } from "../../../test/helpers.ts";
import { block } from "./index.ts";

const parse = (source: string) => parseWith(block, source);

describe("block", () => {
	it("reads columns, blocks, widths and spaces", () => {
		const d = parse(`block-beta
			columns 3
			a b["Bee"]:2
			space:2 c((C))`);
		expect(d.columns).toBe(3);
		expect(d.blocks.map((b) => [b.kind, b.id, b.label, b.shape, b.span])).toEqual([
			["node", "a", "a", "rect", 1],
			["node", "b", "Bee", "rect", 2],
			["space", undefined, "", "rect", 2],
			["node", "c", "C", "circle", 1],
		]);
	});

	it("nests groups with their own columns", () => {
		const d = parse(`block-beta
			block:g:2
			  columns 1
			  x
			  y
			end
			z`);
		expect(d.blocks.map((b) => [b.kind, b.id, b.parent, b.span, b.columns])).toEqual([
			["group", "g", undefined, 2, 1],
			["node", "x", 0, 1, undefined],
			["node", "y", 0, 1, undefined],
			["node", "z", undefined, 1, undefined],
		]);
	});

	it("reads edges with and without text", () => {
		const d = parse(`block-beta
			a b c
			a --> b
			b -- "sync" --- c`);
		expect(d.edges.map((e) => [e.from, e.to, e.label, e.arrow])).toEqual([
			["a", "b", "", true],
			["b", "c", "sync", false],
		]);
	});

	it("names the line and column of an error", () => {
		expect(errorOf(block, "block-beta\na\na --> nope")).toEqual({
			line: 3,
			column: 7,
			message: 'No block with id "nope"',
		});
		expect(errorOf(block, 'block-beta\na b["open')).toEqual({
			line: 2,
			column: 10,
			message: 'Expected "]" to close "["',
		});
		expect(errorOf(block, 'block-beta\nx<["go"]>(right)').message).toBe(
			"Block arrows are not supported",
		);
		expect(errorOf(block, "block-beta\nblock:g\na").message).toBe(
			"Expected `end` to close the open `block`",
		);
		expect(errorOf(block, "block-beta\nend").message).toBe("`end` without an open `block`");
	});

	it("draws classes only, with no inline colours", () => {
		const svg = draw('block-beta\ncolumns 2\na[("DB")] b\nblock:g:2\nc\nend\na --> b');
		expect(svg).toMatch(/^<svg [^>]*class="diagram diagram-block"/);
		expect(svg).toContain("diagram-block-node-cylinder");
		expect(svg).toContain("diagram-cluster-box");
		expect(svg).toContain("marker-end");
		expect(svg).not.toMatch(/\b(fill|stroke|style)=/);
	});
});
