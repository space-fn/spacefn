import { describe, expect, it } from "vitest";

import { draw, errorOf, parseWith } from "../../../test/helpers.ts";
import { requirementDiagram } from "./index.ts";

const parse = (source: string) => parseWith(requirementDiagram, source);

describe("requirementDiagram", () => {
	it("reads requirements with their fields", () => {
		const d = parse(`requirementDiagram
			performanceRequirement fast {
				id: 1.1
				text: "Under 2s"
				risk: Medium
				verifymethod: Test
			}`);
		expect(d.requirements[0]).toMatchObject({
			name: "fast",
			kind: "performanceRequirement",
			id: "1.1",
			text: "Under 2s",
			risk: "medium",
			verifyMethod: "test",
		});
	});

	it("reads elements and links in both directions", () => {
		const d = parse(`requirementDiagram
			requirement r {
				id: 1
			}
			element e {
				type: Component
				docref: a.ts
			}
			e - satisfies -> r
			r <- verifies - e`);
		expect(d.elements[0]).toMatchObject({ name: "e", type: "Component", docRef: "a.ts" });
		expect(d.links.map((l) => [l.from, l.kind, l.to])).toEqual([
			["e", "satisfies", "r"],
			["e", "verifies", "r"],
		]);
	});

	it("names the line of an error", () => {
		expect(
			errorOf(requirementDiagram, "requirementDiagram\nrequirement r {\nrisk: Huge\n}").line,
		).toBe(3);
		expect(errorOf(requirementDiagram, "requirementDiagram\nelement e {\nid: 1\n}").line).toBe(3);
		expect(errorOf(requirementDiagram, "requirementDiagram\nrequirement r {\nid: 1").line).toBe(2);
		expect(
			errorOf(requirementDiagram, "requirementDiagram\nrequirement r {\n}\nr - satisfies -> x")
				.line,
		).toBe(4);
		expect(errorOf(requirementDiagram, "requirementDiagram\nr - likes -> x").line).toBe(2);
	});

	it("draws with classes only", () => {
		const svg = draw(`requirementDiagram
			requirement r {
				id: 1
			}
			element e {
				type: Component
			}
			e - satisfies -> r`);
		expect(svg).toContain('class="diagram diagram-requirement"');
		expect(svg).toContain("«satisfies»");
		expect(svg).not.toMatch(/\s(fill|stroke|style)=/);
	});
});
