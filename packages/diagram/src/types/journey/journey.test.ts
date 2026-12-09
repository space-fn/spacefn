import { describe, expect, it } from "vitest";

import { draw, errorOf, parseWith } from "../../../test/helpers.ts";
import { journey } from "./index.ts";

const parse = (source: string) => parseWith(journey, source);

describe("journey", () => {
	it("reads sections, tasks, scores and actors", () => {
		const j = parse(`journey
			title My day
			Wake up: 2
			section Work
				Commute: 3: Me, Cat
				Code: 5: Me
			accTitle: ignored`);
		expect(j.title).toBe("My day");
		expect(j.actors).toEqual(["Me", "Cat"]);
		expect(
			j.sections.map((s) => [
				s.label,
				s.tasks.map((t) => `${t.label} ${t.score} ${t.actors.join("+")}`),
			]),
		).toEqual([
			["", ["Wake up 2 "]],
			["Work", ["Commute 3 Me+Cat", "Code 5 Me"]],
		]);
	});

	it("names the line and column of an error", () => {
		expect(errorOf(journey, "journey\n  Make tea")).toEqual({
			line: 2,
			column: 3,
			message: 'Expected a task such as "Make tea: 5: Me", found "Make tea"',
		});
		expect(errorOf(journey, "journey\nTea: 7: Me")).toEqual({
			line: 2,
			column: 6,
			message: 'Expected a score from 1 to 5, found "7"',
		});
	});

	it("draws classes only, with a face per task", () => {
		const svg = draw(`journey
			section Go
				Happy: 5: A
				Meh: 3: B
				Sad: 1: A`);
		expect(svg).toMatch(/^<svg [^>]*class="diagram diagram-journey"/);
		expect(svg).toContain("diagram-journey-face-happy");
		expect(svg).toContain("diagram-journey-face-neutral");
		expect(svg).toContain("diagram-journey-face-sad");
		expect(svg).toContain("diagram-journey-actor diagram-journey-actor-2");
		expect(svg).not.toMatch(/\b(fill|stroke|style)=/);
	});
});
