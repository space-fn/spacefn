import { describe, expect, it } from "vitest";

import { draw, errorOf, parseWith } from "../../../test/helpers.ts";
import { stateDiagram } from "./index.ts";

const parse = (source: string) => parseWith(stateDiagram, source);

describe("stateDiagram", () => {
	it("reads transitions, with [*] as start and end per scope", () => {
		const d = parse(`stateDiagram-v2
			[*] --> Idle
			Idle --> Busy : start
			Busy --> [*]`);
		expect(d.transitions.map((t) => [t.from, t.to, t.label])).toEqual([
			["[*]start", "Idle", ""],
			["Idle", "Busy", "start"],
			["Busy", "[*]end", ""],
		]);
		expect(d.states.map((s) => s.kind)).toEqual(["start", "state", "state", "end"]);
	});

	it("reads labels, descriptions and special states", () => {
		const d = parse(`stateDiagram
			state "Waiting for pay" as Wait
			Wait : Times out after 1h
			Wait : Second line
			state fork1 <<fork>>
			state join1 <<join>>
			state pick <<choice>>
			state Busy as "Doing work"`);
		const byId = Object.fromEntries(d.states.map((s) => [s.id, s]));
		expect(byId.Wait).toMatchObject({
			label: "Waiting for pay",
			description: ["Times out after 1h", "Second line"],
		});
		expect([byId.fork1!.kind, byId.join1!.kind, byId.pick!.kind]).toEqual([
			"fork",
			"join",
			"choice",
		]);
		expect(byId.Busy!.label).toBe("Doing work");
	});

	it("nests composite states with their own start and end", () => {
		const d = parse(`stateDiagram-v2
			state Outer {
				[*] --> A
				state Inner {
					[*] --> B
				}
				A --> Inner
			}
			Outer --> Done`);
		const byId = Object.fromEntries(d.states.map((s) => [s.id, s]));
		expect(byId.Outer!.composite).toBe(true);
		expect(byId.A!.parent).toBe("Outer");
		expect(byId.B!.parent).toBe("Inner");
		expect(byId["Outer[*]start"]!.parent).toBe("Outer");
		expect(byId["Inner[*]start"]!.parent).toBe("Inner");
		expect(byId.Done!.parent).toBeUndefined();
	});

	it("reads one-line and block notes", () => {
		const d = parse(`stateDiagram-v2
			A --> B
			note right of A : quick
			note left of B
				first
				second
			end note`);
		expect(d.notes.map((n) => [n.for, n.side, n.text])).toEqual([
			["A", "right", "quick"],
			["B", "left", "first\nsecond"],
		]);
	});

	it("reads direction and ignores styling", () => {
		const d = parse(`stateDiagram-v2
			direction LR
			classDef hot fill:#f00
			A:::hot --> B
			class A hot`);
		expect(d.direction).toBe("LR");
		expect(d.transitions).toHaveLength(1);
		expect(d.states.map((s) => s.id)).toEqual(["A", "B"]);
	});

	it("names the line of an error", () => {
		expect(errorOf(stateDiagram, "stateDiagram-v2\nA --> B\nA -> B").line).toBe(3);
		expect(errorOf(stateDiagram, "stateDiagram-v2\nstate X {\nA --> B").message).toContain(
			"closing",
		);
		expect(errorOf(stateDiagram, "stateDiagram-v2\nstate X {\nA\n--\nB\n}").line).toBe(4);
		expect(errorOf(stateDiagram, "stateDiagram-v2\nnote left of A\ntext").message).toContain(
			"end note",
		);
	});

	it("draws with classes only", () => {
		const svg = draw(`stateDiagram-v2
			[*] --> A
			state C {
				[*] --> D
			}
			A --> C : go
			C --> [*]
			note right of A : hi`);
		expect(svg).toContain('class="diagram diagram-state"');
		expect(svg).toContain("diagram-composite");
		expect(svg).not.toMatch(/\s(fill|stroke|style)=/);
	});
});
