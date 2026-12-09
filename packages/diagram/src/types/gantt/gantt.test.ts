import { describe, expect, it } from "vitest";

import { draw, errorOf, parseWith } from "../../../test/helpers.ts";
import { gantt } from "./index.ts";

const parse = (source: string) => parseWith(gantt, source);
const day = (d: string) => Date.parse(`${d}T00:00:00Z`);

describe("gantt", () => {
	it("reads tasks with ids, tags, durations and after", () => {
		const g = parse(`gantt
			title Plan
			dateFormat YYYY-MM-DD
			axisFormat %d/%m
			tickInterval 1week
			todayMarker off
			section A
				One   :done, a1, 2024-01-01, 3d
				Two   :crit, active, after a1, 2024-01-10
				Three :2d
			section B
				Four  :milestone, b1, after a1, 0d
				Five  :2024-01-02, until b1`);
		expect(g.title).toBe("Plan");
		expect(g.axisFormat).toBe("%d/%m");
		expect(g.tickInterval).toMatchObject({ count: 1, unit: "week" });
		const [a, b] = g.sections;
		expect(a!.tasks.map((t) => [t.label, t.id, t.start, t.end])).toEqual([
			["One", "a1", day("2024-01-01"), day("2024-01-04")],
			["Two", undefined, day("2024-01-04"), day("2024-01-10")],
			["Three", undefined, day("2024-01-10"), day("2024-01-12")],
		]);
		expect(a!.tasks.map((t) => [t.done, t.active, t.crit])).toEqual([
			[true, false, false],
			[false, true, true],
			[false, false, false],
		]);
		expect(b!.tasks[0]).toMatchObject({
			milestone: true,
			start: day("2024-01-04"),
			end: day("2024-01-04"),
		});
		expect(b!.tasks[1]).toMatchObject({ start: day("2024-01-02"), end: day("2024-01-04") });
	});

	it("reads other date formats and inclusive end dates", () => {
		const g = parse(`gantt
			dateFormat DD.MM.YYYY HH:mm
			inclusiveEndDates
			Call :05.03.2024 09:30, 05.03.2024 10:00`);
		expect(g.sections[0]!.tasks[0]).toMatchObject({
			start: Date.parse("2024-03-05T09:30:00Z"),
			end: Date.parse("2024-03-06T10:00:00Z"),
		});
	});

	it("names the line and column of an error", () => {
		expect(errorOf(gantt, "gantt\n  One :3d")).toEqual({
			line: 2,
			column: 8,
			message: "The first task needs a start date",
		});
		expect(errorOf(gantt, "gantt\nOne :2024-01-01, 3x").message).toBe(
			'Expected an end date or a duration such as 3d, found "3x"',
		);
		expect(errorOf(gantt, "gantt\nOne :after z, 3d")).toMatchObject({
			column: 6,
			message: 'No task with id "z" before this line',
		});
		expect(errorOf(gantt, "gantt\nexcludes weekends").message).toBe("`excludes` isn't supported");
		expect(errorOf(gantt, "gantt\ndateFormat X").message).toBe(
			"A dateFormat may use only YYYY, MM, DD, HH, mm and ss",
		);
		expect(errorOf(gantt, "gantt\njust words").line).toBe(2);
	});

	it("draws names beside the bars, classes only", () => {
		const svg = draw(`gantt
			section A
				A rather long task name :crit, a1, 2024-01-01, 3d
				Done :done, 2d
				Ship :milestone, 0d`);
		expect(svg).toMatch(/^<svg [^>]*class="diagram diagram-gantt"/);
		expect(svg).toContain('class="diagram-gantt-bar diagram-gantt-crit"');
		expect(svg).toContain('class="diagram-gantt-bar diagram-gantt-done"');
		expect(svg).toContain('class="diagram-gantt-milestone"');
		expect(svg).toContain(">2024-01-01<");
		// Every bar starts right of the widest name.
		const nameEnd = 10 + "A rather long task name".length * 12 * 0.6;
		const bars = [...svg.matchAll(/class="diagram-gantt-bar[^"]*" x="([\d.]+)"/g)].map((m) =>
			Number(m[1]),
		);
		expect(bars.length).toBe(2);
		for (const x of bars) expect(x).toBeGreaterThan(nameEnd);
		expect(svg).not.toMatch(/\b(fill|stroke|style)=/);
	});
});
