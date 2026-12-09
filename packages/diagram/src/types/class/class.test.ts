import { describe, expect, it } from "vitest";

import { draw, errorOf, parseWith } from "../../../test/helpers.ts";
import { classDiagram } from "./index.ts";

const parse = (source: string) => parseWith(classDiagram, source);

describe("classDiagram", () => {
	it("reads classes with members from a body and from `Name : member` lines", () => {
		const d = parse(`classDiagram
			class Order {
				+String id
				+total() Money
			}
			Order : +cancel() void
			class Empty`);
		const order = d.classes.find((c) => c.id === "Order")!;
		expect(order.attributes.map((m) => m.text)).toEqual(["+String id"]);
		expect(order.methods.map((m) => m.text)).toEqual(["+total() Money", "+cancel() void"]);
		expect(d.classes.map((c) => c.id)).toEqual(["Order", "Empty"]);
	});

	it("marks static and abstract members", () => {
		const d = parse(`classDiagram
			class A {
				+count$
				+make()$ A
				+draw()*
			}`);
		const a = d.classes[0]!;
		expect(a.attributes).toEqual([expect.objectContaining({ text: "+count", kind: "static" })]);
		expect(a.methods.map((m) => [m.text, m.kind])).toEqual([
			["+make() A", "static"],
			["+draw()", "abstract"],
		]);
	});

	it("reads generics, labels and annotations", () => {
		const d = parse(`classDiagram
			class Box~T~ {
				<<interface>>
				+List~T~ items
			}
			class Api["Public API"]
			<<service>> Api`);
		const box = d.classes.find((c) => c.id === "Box")!;
		expect(box.label).toBe("Box<T>");
		expect(box.annotation).toBe("interface");
		expect(box.attributes[0]!.text).toBe("+List<T> items");
		const api = d.classes.find((c) => c.id === "Api")!;
		expect(api.label).toBe("Public API");
		expect(api.annotation).toBe("service");
	});

	it("reads every relation kind with cardinalities and labels", () => {
		const d = parse(`classDiagram
			A <|-- B
			C *-- D
			E o-- F
			G --> H
			I -- J
			K ..> L
			M ..|> N
			O "1" --> "*" P : owns`);
		expect(d.relations.map((r) => [r.from, r.fromEnd, r.toEnd, r.dashed])).toEqual([
			["A", "inheritance", "none", false],
			["C", "composition", "none", false],
			["E", "aggregation", "none", false],
			["G", "none", "arrow", false],
			["I", "none", "none", false],
			["K", "none", "arrow", true],
			["M", "none", "inheritance", true],
			["O", "none", "arrow", false],
		]);
		expect(d.relations.at(-1)).toMatchObject({
			fromCardinality: "1",
			toCardinality: "*",
			label: "owns",
		});
	});

	it("groups classes in namespaces and reads notes", () => {
		const d = parse(`classDiagram
			namespace Shop {
				class Cart
				class Item
			}
			note for Cart "Kept for 7 days"
			note "General"`);
		expect(d.namespaces).toEqual(["Shop"]);
		expect(d.classes.map((c) => c.namespace)).toEqual(["Shop", "Shop"]);
		expect(d.notes.map((n) => [n.text, n.for])).toEqual([
			["Kept for 7 days", "Cart"],
			["General", undefined],
		]);
	});

	it("reads direction and ignores styling lines", () => {
		const d = parse(`classDiagram
			direction RL
			class A
			style A fill:#f00
			classDef hot fill:#f00
			cssClass "A" hot`);
		expect(d.direction).toBe("RL");
		expect(d.classes).toHaveLength(1);
	});

	it("names the line of an error", () => {
		expect(errorOf(classDiagram, "classDiagram\nclass A\nA ~~> B")).toMatchObject({ line: 3 });
		expect(errorOf(classDiagram, "classDiagram\nclass A {\n+x")).toMatchObject({
			line: 2,
			message: expect.stringContaining("closing"),
		});
		expect(errorOf(classDiagram, "classDiagram\n}").line).toBe(2);
	});

	it("draws with classes only", () => {
		const svg = draw(`classDiagram
			class A {
				+x
				+y()
			}
			A <|-- B : is
			A *-- C
			note for A "hi"`);
		expect(svg).toContain('class="diagram diagram-class"');
		expect(svg).toContain("t-triangle");
		expect(svg).toContain("t-diamond");
		expect(svg).not.toMatch(/\s(fill|stroke|style)=/);
	});
});
