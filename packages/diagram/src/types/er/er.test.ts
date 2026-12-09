import { describe, expect, it } from "vitest";

import { draw, errorOf, parseWith } from "../../../test/helpers.ts";
import { erDiagram } from "./index.ts";

const parse = (source: string) => parseWith(erDiagram, source);

describe("erDiagram", () => {
	it("reads every cardinality on both ends", () => {
		const d = parse(`erDiagram
			A |o--o| B : r1
			A ||--|| B : r2
			A }o--o{ B : r3
			A }|..|{ B : r4`);
		expect(d.relationships.map((r) => [r.fromCardinality, r.toCardinality, r.identifying])).toEqual(
			[
				["zero-one", "zero-one", true],
				["one", "one", true],
				["zero-many", "zero-many", true],
				["one-many", "one-many", false],
			],
		);
		expect(d.entities.map((e) => e.id)).toEqual(["A", "B"]);
	});

	it("reads quoted labels and names", () => {
		const d = parse(`erDiagram
			"Line item" }|--|| ORDER : "belongs to"`);
		expect(d.relationships[0]).toMatchObject({
			from: "Line item",
			to: "ORDER",
			label: "belongs to",
		});
	});

	it("reads attributes with keys and comments, and entity aliases", () => {
		const d = parse(`erDiagram
			P["Product"] {
				uuid id PK
				uuid shop_id PK, FK "owner"
				decimal(10,2) price
				string[] tags
			}`);
		const p = d.entities[0]!;
		expect(p.label).toBe("Product");
		expect(p.attributes.map((a) => [a.type, a.name, a.keys, a.comment])).toEqual([
			["uuid", "id", ["PK"], ""],
			["uuid", "shop_id", ["PK", "FK"], "owner"],
			["decimal(10,2)", "price", [], ""],
			["string[]", "tags", [], ""],
		]);
	});

	it("reads direction and ignores styling", () => {
		const d = parse(`erDiagram
			direction LR
			A ||--o{ B : has
			style A fill:#f00`);
		expect(d.direction).toBe("LR");
	});

	it("names the line of an error", () => {
		expect(errorOf(erDiagram, "erDiagram\nA ||--o{ B").line).toBe(2);
		expect(errorOf(erDiagram, "erDiagram\nA {\nstring\n}").line).toBe(3);
		expect(errorOf(erDiagram, "erDiagram\nA {\nstring name").message).toContain("closing");
	});

	it("draws with classes only", () => {
		const svg = draw(`erDiagram
			A ||--o{ B : has
			A {
				int id PK
			}`);
		expect(svg).toContain('class="diagram diagram-er"');
		expect(svg).toContain("t-er-one");
		expect(svg).toContain("t-er-zero-many");
		expect(svg).not.toMatch(/\s(fill|stroke|style)=/);
	});
});
