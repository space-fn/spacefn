import { describe, expect, it } from "vitest";

import { draw, errorOf, parseWith } from "../../../test/helpers.ts";
import { mindmap } from "./index.ts";

const parse = (source: string) => parseWith(mindmap, source);

describe("mindmap", () => {
	it("nests nodes by indentation", () => {
		const map = parse(`mindmap
			root
			  a
			    a1
			  b
			      b1
			    b2`);
		expect(map.nodes.map((n) => [n.label, n.depth, n.parent])).toEqual([
			["root", 0, undefined],
			["a", 1, 0],
			["a1", 2, 1],
			["b", 1, 0],
			["b1", 2, 3],
			["b2", 2, 3],
		]);
	});

	it("reads every shape, with or without an id", () => {
		const map = parse(`mindmap
			r((circle))
			  plain text
			  s[square]
			  (rounded)
			  b))bang((
			  c)cloud(
			  h{{hex}}`);
		expect(map.nodes.map((n) => [n.label, n.shape])).toEqual([
			["circle", "circle"],
			["plain text", "default"],
			["square", "square"],
			["rounded", "rounded"],
			["bang", "bang"],
			["cloud", "cloud"],
			["hex", "hexagon"],
		]);
	});

	it("reads quoted labels and <br>", () => {
		expect(parse(`mindmap\nr["one<br>two"]`).nodes[0]?.label).toBe("one\ntwo");
	});

	it("ignores icons, classes and comments", () => {
		const map = parse(`mindmap
			root
			  a:::urgent
			  ::icon(fa fa-book)
			  %% note
			  b`);
		expect(map.nodes.map((n) => n.label)).toEqual(["root", "a", "b"]);
	});

	it("names the line and column of an error", () => {
		expect(errorOf(mindmap, "mindmap\n  root\n  second")).toEqual({
			line: 3,
			column: 3,
			message: "A mindmap has one root; indent this line under it",
		});
		expect(errorOf(mindmap, "mindmap\nroot\n  a[open")).toEqual({
			line: 3,
			column: 9,
			message: 'Expected "]" to close "["',
		});
		expect(errorOf(mindmap, "mindmap").message).toBe("A mindmap needs a root node");
		expect(errorOf(mindmap, "mindmap LR\nroot").line).toBe(1);
	});

	it("draws classes only, with no inline colours", () => {
		const svg = draw("mindmap\nroot\n  a\n    a1\n  b))boom((");
		expect(svg).toMatch(/^<svg [^>]*class="diagram diagram-mindmap"/);
		expect(svg).toContain("diagram-mind-root");
		expect(svg).toContain("diagram-mind-shape-bang");
		expect(svg).toContain("diagram-mind-edge diagram-mind-hue-2");
		expect(svg).not.toMatch(/\b(fill|stroke|style)=/);
	});
});
