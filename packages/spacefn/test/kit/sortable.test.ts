import { Effect, Schema } from "effect";
import { Html as EffectHtml } from "effect/ui/html";
import { HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { describe, expect, it } from "vitest";

import * as Ui from "../../src/kit/builders.ts";
import { kanban, sortableList } from "../../src/kit/html.ts";

const NAMES: Record<string, string> = { a: "Alpha", b: "Beta", c: "Gamma" };

/** A Page keeping a sortable list's order, shown joined. */
const Priorities = EffectHtml.component({
	name: "Priorities",
	model: Schema.Array(Schema.String),
	message: Schema.Array(Schema.String),
}).make({
	init: () => ["a", "b", "c"],
	update: (_, order) => order,
	view: (h, order) =>
		h.div.children(
			h.output.children(order.join(",")),
			Ui.sortableList(h, {
				label: "Priorities",
				handle: true,
				items: order.map((id) => ({ id, content: NAMES[id] })),
				onReorder: (next) => next,
			}),
		),
});

const Card = Schema.Struct({ id: Schema.String, column: Schema.String });
const Move = Schema.Struct({
	id: Schema.String,
	from: Schema.String,
	to: Schema.String,
	index: Schema.Number,
});

/** A Page keeping a board's cards in order, the last move shown as JSON. */
const Board = EffectHtml.component({
	name: "Board",
	model: Schema.Struct({ cards: Schema.Array(Card), last: Schema.String }),
	message: Move,
}).make({
	init: () => ({
		cards: [
			{ id: "a", column: "todo" },
			{ id: "b", column: "todo" },
			{ id: "c", column: "done" },
		],
		last: "",
	}),
	update: ($, move) => {
		const card = { id: move.id, column: move.to };
		const rest = $.model.cards.filter((each) => each.id !== move.id);
		const before = rest.filter((each) => each.column === move.to)[move.index];
		const at = before ? rest.indexOf(before) : rest.length;
		return $.set({
			cards: [...rest.slice(0, at), card, ...rest.slice(at)],
			last: JSON.stringify(move),
		});
	},
	view: (h, model) =>
		h.div.children(
			h.output.children(model.last),
			Ui.kanban(h, {
				label: "Tasks",
				columns: [
					{ id: "todo", title: "To do" },
					{ id: "done", title: "Done" },
				].map((column) => ({
					...column,
					cards: model.cards
						.filter((card) => card.column === column.id)
						.map((card) => ({ id: card.id, content: NAMES[card.id] })),
				})),
				onMove: (move) => move,
			}),
		),
});

const scene = <C extends typeof Priorities | typeof Board>(
	component: C,
	f: (s: HtmlScene.Steps<C>) => unknown,
) =>
	Effect.gen(function* () {
		f(yield* HtmlScene.make(component, {} as never));
	}).pipe(Effect.scoped, Effect.runSync);

const out = Locator.tag("output");
const value = Locator.className("ui-sortable-value");
const item = (id: string) => Locator.attr("data-id", id);

describe("Ui.sortableList", () => {
	it("sends the new order from its hidden input, and draws the items in it", () =>
		scene(Priorities, (s) =>
			s
				.expect(value)
				.toHaveValue("a,b,c")
				.change(value, "c,a,b")
				.expect(out)
				.toHaveText("c,a,b")
				.expect(value)
				.toHaveValue("c,a,b")
				.expect(Locator.inside(Locator.className("ui-sortable-list"), item("c")))
				.toExist(),
		));

	it("keeps the order in a named hidden input for a form", () => {
		const html = sortableList({ items: [{ id: "a", content: "Alpha" }], name: "order" });
		expect(html.toString()).not.toContain("data-controlled");
		expect(html.toString()).toContain('name="order"');
		expect(html.toString()).toContain('value="a"');
	});

	it("draws a grip to drag by, or makes the item itself take focus", () => {
		const grip = sortableList({ items: [{ id: "a", content: "Alpha" }], handle: true }).toString();
		expect(grip).toContain('class="ui-sortable-handle"');
		expect(grip).not.toContain('tabindex="0"');
		const whole = sortableList({ items: [{ id: "a", content: "Alpha" }] }).toString();
		expect(whole).not.toContain("ui-sortable-handle");
		expect(whole).toContain('tabindex="0"');
		expect(whole).toContain('aria-live="assertive"');
	});
});

describe("Ui.kanban", () => {
	it("sends a card's move and draws it in its new column", () =>
		scene(Board, (s) =>
			s
				.change(value, JSON.stringify({ id: "a", from: "todo", to: "done", index: 1 }))
				.expect(out)
				.toHaveText('{"id":"a","from":"todo","to":"done","index":1}')
				.expect(Locator.inside(Locator.attr("data-id", "done"), item("a")))
				.toExist()
				.expect(
					Locator.inside(Locator.attr("data-id", "done"), Locator.className("ui-kanban-count")),
				)
				.toHaveText("2"),
		));

	it("counts each column's cards and keeps an add slot in its header", () => {
		const board = kanban({
			columns: [
				{ id: "todo", title: "To do", cards: [{ id: "a", content: "Alpha" }], add: "Add" },
				{ id: "done", title: "Done", cards: [] },
			],
		}).toString();
		expect(board).toContain('aria-label="1 card"');
		expect(board).toContain('<div class="ui-kanban-add">Add</div>');
		expect(board).toContain('data-sortable="board"');
	});
});
