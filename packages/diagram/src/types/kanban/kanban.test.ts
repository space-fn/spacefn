import { describe, expect, it } from "vitest";

import { draw, errorOf, parseWith } from "../../../test/helpers.ts";
import { kanban } from "./index.ts";

const parse = (source: string) => parseWith(kanban, source);

describe("kanban", () => {
	it("reads columns at the outer indent and cards under them", () => {
		const board = parse(`kanban
			Todo
			  [Write docs]
			  blog[Write a blog post]
			done[Done]
			  ship`);
		expect(board.columns.map((c) => [c.label, c.cards.map((card) => card.label)])).toEqual([
			["Todo", ["Write docs", "Write a blog post"]],
			["Done", ["ship"]],
		]);
	});

	it("reads card metadata", () => {
		const board = parse(`kanban
			todo[Todo]
			  a[Task]@{ ticket: MC-1, assigned: 'K, S', priority: 'Very High' }`);
		const card = board.columns[0]!.cards[0]!;
		expect([card.ticket, card.assigned, card.priority]).toEqual(["MC-1", "K, S", "Very High"]);
	});

	it("names the line and column of an error", () => {
		expect(errorOf(kanban, "kanban\ntodo\n  a[Task]@{ owner: 'me' }")).toEqual({
			line: 3,
			column: 13,
			message: 'Unknown key "owner"; expected assigned, ticket, priority',
		});
		expect(errorOf(kanban, "kanban\ntodo\n  a[Task]@{ priority: 'Urgent' }").message).toBe(
			'Unknown priority "Urgent"; expected Very High, High, Low, Very Low',
		);
		expect(errorOf(kanban, "kanban\ntodo\n  a[Task")).toEqual({
			line: 3,
			column: 9,
			message: 'Expected "]" to close "["',
		});
		expect(errorOf(kanban, "kanban").message).toBe("A kanban needs at least one column");
		expect(errorOf(kanban, "kanban board\ntodo").line).toBe(1);
	});

	it("draws classes only, with no inline colours", () => {
		const svg = draw(
			"kanban\ntodo[Todo]\n  a[A long task that wraps over lines]@{ priority: 'High', assigned: 'me' }",
		);
		expect(svg).toMatch(/^<svg [^>]*class="diagram diagram-kanban"/);
		expect(svg).toContain("diagram-kanban-priority-high");
		expect(svg).toContain("diagram-kanban-assigned");
		expect(svg.match(/<tspan/g)!.length).toBeGreaterThan(3);
		expect(svg).not.toMatch(/\b(fill|stroke|style)=/);
	});
});
