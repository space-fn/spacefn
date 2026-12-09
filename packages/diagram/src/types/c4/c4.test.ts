import { describe, expect, it } from "vitest";

import { draw, errorOf, parseWith } from "../../../test/helpers.ts";
import { c4 } from "./index.ts";

const parse = (source: string) => parseWith(c4, source);

describe("c4", () => {
	it("reads elements with their kind, variant and text", () => {
		const m = parse(`C4Context
			title Bank
			Person(user, "Customer", "Has an account")
			SystemDb_Ext(main, "Mainframe", "Stores accounts", $tags="legacy")
			ContainerQueue(q, "Queue", "Kafka", "Events")`);
		expect(m.title).toBe("Bank");
		expect(m.level).toBe("C4Context");
		expect(
			m.elements.map((e) => [e.alias, e.kind, e.variant, e.external, e.technology, e.description]),
		).toEqual([
			["user", "person", "plain", false, undefined, "Has an account"],
			["main", "system", "db", true, undefined, "Stores accounts"],
			["q", "container", "queue", false, "Kafka", "Events"],
		]);
	});

	it("nests boundaries and places elements in them", () => {
		const m = parse(`C4Deployment
			Deployment_Node(cloud, "Cloud", "AWS") {
			  Node(vm, "VM") {
			    Container(api, "API")
			  }
			}`);
		expect(m.boundaries.map((b) => [b.alias, b.kind, b.type, b.parent])).toEqual([
			["cloud", "node", "AWS", undefined],
			["vm", "node", "", "cloud"],
		]);
		expect(m.elements[0]?.parent).toBe("vm");
	});

	it("reads relationships, their direction and step", () => {
		const m = parse(`C4Dynamic
			System(a, "A")
			System(b, "B")
			Rel(a, b, "Calls", "HTTPS")
			BiRel(a, b, "Syncs")
			Rel_Back(a, b, "Replies")
			RelIndex(2, a, b, "Retries")
			UpdateRelStyle(a, b, $textColor="red")`);
		expect(m.rels.map((r) => [r.from, r.to, r.label, r.technology, r.direction, r.index])).toEqual([
			["a", "b", "Calls", "HTTPS", "forward", undefined],
			["a", "b", "Syncs", undefined, "both", undefined],
			["a", "b", "Replies", undefined, "back", undefined],
			["a", "b", "Retries", undefined, "forward", "2"],
		]);
	});

	it("names the line and column of an error", () => {
		expect(errorOf(c4, 'C4Context\nSystem(a, "A")\nRel(a, nope, "x")')).toEqual({
			line: 3,
			column: 8,
			message: 'No element with alias "nope"',
		});
		expect(errorOf(c4, 'C4Context\nWidget(a, "A")').message).toBe('Unknown C4 statement "Widget"');
		expect(errorOf(c4, 'C4Context\nSystem_Boundary(b, "B")').message).toBe(
			'Expected "{" after System_Boundary(…)',
		);
		expect(errorOf(c4, 'C4Context\nBoundary(b, "B") {\nSystem(a, "A")').message).toBe(
			'Expected "}" to close boundary "b"',
		);
		expect(errorOf(c4, "C4Context\n}").message).toBe("`}` without an open boundary");
		expect(errorOf(c4, "C4Thing").line).toBe(1);
	});

	it("draws classes only, with no inline colours", () => {
		const svg = draw(`C4Container
			Person(u, "User")
			Container_Boundary(b, "App") {
			  ContainerDb(db, "DB", "SQL", "Stores everything the app needs to remember")
			}
			Rel(u, db, "Reads")`);
		expect(svg).toMatch(/^<svg [^>]*class="diagram diagram-c4"/);
		expect(svg).toContain("diagram-c4-person");
		expect(svg).toContain("diagram-c4-boundary-box");
		expect(svg).toContain("[Container: SQL]");
		expect(svg).not.toMatch(/\b(fill|stroke|style)=/);
	});
});
