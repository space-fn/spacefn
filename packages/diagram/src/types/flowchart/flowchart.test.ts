import { describe, expect, it } from "vitest";

import { draw, errorOf, parseWith } from "../../../test/helpers.ts";
import { flowchart } from "./index.ts";

const parse = (source: string) => parseWith(flowchart, source);

describe("flowchart", () => {
	it("reads the direction, defaulting TD to TB", () => {
		expect(parse("flowchart LR\nA").direction).toBe("LR");
		expect(parse("graph TD\nA").direction).toBe("TB");
		expect(parse("flowchart\nA").direction).toBe("TB");
	});

	it("reads every node shape", () => {
		const shapes = parse(`flowchart TB
			a[rect] --- b(round) --- c([stadium]) --- d[[sub]] --- e[(db)]
			f((circle)) --- g(((double))) --- h>flag] --- i{diamond} --- j{{hex}}
			k[/para/] --- l[\\alt\\] --- m[/trap\\] --- n[\\trapalt/]`).nodes.map((n) => [n.id, n.shape]);
		expect(Object.fromEntries(shapes)).toEqual({
			a: "rect",
			b: "round",
			c: "stadium",
			d: "subroutine",
			e: "cylinder",
			f: "circle",
			g: "double-circle",
			h: "flag",
			i: "diamond",
			j: "hexagon",
			k: "parallelogram",
			l: "parallelogram-alt",
			m: "trapezoid",
			n: "trapezoid-alt",
		});
	});

	it("reads edge strokes, heads, labels and lengths", () => {
		const edges = parse(`flowchart LR
			A --> B
			B --- C
			C -.-> D
			D ==> E
			E ~~~ F
			F <--> G
			G --o H
			H --x I
			I -->|yes| J
			J -- no --> K
			K -. maybe .-> L
			L == sure ==> M
			M ----> N`).edges.map(
			(e) => `${e.from}${e.to} ${e.stroke} ${e.start}/${e.end} ${e.label} ${e.length}`,
		);
		expect(edges).toEqual([
			"AB solid none/arrow  0",
			"BC solid none/none  1",
			"CD dotted none/arrow  0",
			"DE thick none/arrow  0",
			"EF invisible none/none  1",
			"FG solid arrow/arrow  0",
			"GH solid none/circle  0",
			"HI solid none/cross  0",
			"IJ solid none/arrow yes 0",
			"JK solid none/arrow no 0",
			"KL dotted none/arrow maybe 0",
			"LM thick none/arrow sure 0",
			"MN solid none/arrow  2",
		]);
	});

	it("reads chains, & groups and ; separated statements", () => {
		const chart = parse("flowchart LR\nA & B --> C --> D; D --> E");
		expect(chart.edges.map((e) => e.from + e.to)).toEqual(["AC", "BC", "CD", "DE"]);
	});

	it("reads quoted labels, <br> and entities", () => {
		const [a, b] = parse(`flowchart LR\nA["Say #quot;hi#quot; [now]"] --> B[one<br/>two]`).nodes;
		expect(a?.label).toBe('Say "hi" [now]');
		expect(b?.label).toBe("one\ntwo");
	});

	it("keeps a node's first label and shape when it is mentioned again", () => {
		const [a] = parse("flowchart LR\nA[Start] --> B\nB --> A").nodes;
		expect(a?.label).toBe("Start");
	});

	it("nests subgraphs and places nodes in them", () => {
		const chart = parse(`flowchart TB
			subgraph outer [Outer box]
				direction LR
				subgraph inner
					x --> y
				end
				z
			end
			outer --> w`);
		expect(chart.subgraphs.map((s) => [s.id, s.label, s.parent, s.direction])).toEqual([
			["inner", "inner", "outer", undefined],
			["outer", "Outer box", undefined, "LR"],
		]);
		expect(chart.nodes.map((n) => [n.id, n.parent])).toEqual([
			["x", "inner"],
			["y", "inner"],
			["z", "outer"],
			["w", undefined],
		]);
	});

	it("ignores styling and comments", () => {
		const chart = parse(`%%{init: {"theme":"dark"}}%%
			flowchart LR
			%% a comment
			A:::hot --> B %% trailing
			classDef hot fill:#f00
			class A hot
			style B fill:#0f0
			linkStyle 0 stroke:#00f
			click A "https://example.com"`);
		expect(chart.nodes.map((n) => n.id)).toEqual(["A", "B"]);
	});

	it("reads a title from front matter", () => {
		expect(parse("---\ntitle: Hello\n---\nflowchart LR\nA").title).toBe("Hello");
	});

	it("names the line and column of an error", () => {
		expect(errorOf(flowchart, "flowchart LR\nA --> B\nA -> B")).toEqual({
			line: 3,
			column: 3,
			message: 'Expected an edge such as --> or ---, found "-> B"',
		});
		expect(errorOf(flowchart, "flowchart LR\nA[open --> B").line).toBe(2);
		expect(errorOf(flowchart, "flowchart LR\nsubgraph s\nA").message).toBe(
			'subgraph "s" has no `end`',
		);
		expect(errorOf(flowchart, "flowchart LR\nend").message).toBe(
			"`end` without a matching `subgraph`",
		);
		expect(errorOf(flowchart, "sequence\nA").line).toBe(1);
	});

	it("draws classes only, with no inline colours", () => {
		const svg = draw(`flowchart LR
			A([Start]) --> B{Ok?}
			B -->|yes| C[(Store)]
			subgraph S [Group]
				C
			end`);
		expect(svg).toMatch(/^<svg [^>]*class="diagram diagram-flowchart"/);
		expect(svg).toContain('class="diagram-node diagram-node-diamond"');
		expect(svg).toContain('class="diagram-cluster-box"');
		expect(svg).toContain('marker-end="url(#t-arrow)"');
		expect(svg).toContain(">yes<");
		expect(svg).not.toMatch(/\b(fill|stroke|style)=/);
	});
});
