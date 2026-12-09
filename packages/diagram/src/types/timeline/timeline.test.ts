import { describe, expect, it } from "vitest";

import { draw, errorOf, parseWith } from "../../../test/helpers.ts";
import { timeline } from "./index.ts";

const parse = (source: string) => parseWith(timeline, source);

describe("timeline", () => {
	it("reads sections, periods and events, with continuation lines", () => {
		const t = parse(`timeline LR
			title History
			2001
			section Later
				2002 : one : two
				     : three
				2003 : four`);
		expect(t.title).toBe("History");
		expect(t.sections.map((s) => [s.label, s.periods.map((p) => [p.label, ...p.events])])).toEqual([
			["", [["2001"]]],
			[
				"Later",
				[
					["2002", "one", "two", "three"],
					["2003", "four"],
				],
			],
		]);
	});

	it("names the line and column of an error", () => {
		expect(errorOf(timeline, "timeline TD")).toEqual({
			line: 1,
			column: 1,
			message: 'Only left-to-right timelines are supported, found "TD"',
		});
		expect(errorOf(timeline, "timeline\n  : lost")).toEqual({
			line: 2,
			column: 3,
			message: "An event needs a time period before it",
		});
	});

	it("draws classes only, coloured by section", () => {
		const svg = draw(`timeline
			section A
				2001 : x
			section B
				2002 : y`);
		expect(svg).toMatch(/^<svg [^>]*class="diagram diagram-timeline"/);
		expect(svg).toContain("diagram-timeline-period diagram-timeline-colour-2");
		expect(svg).toContain('class="diagram-timeline-event-box"');
		expect(svg).toContain(">y<");
		expect(svg).not.toMatch(/\b(fill|stroke|style)=/);
	});
});
