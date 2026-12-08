import { Effect, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Html as EffectHtml, HtmlServer } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { describe, expect, it } from "vitest";

import { Table } from "../../src/kit/blocks/table.ts";

interface Shop {
	readonly id: string;
	readonly name: string;
	readonly plan: string;
	readonly orders: number;
}

const shops: ReadonlyArray<Shop> = [
	{ id: "a", name: "Acme", plan: "pro", orders: 12 },
	{ id: "b", name: "Bolt", plan: "free", orders: 3 },
];

const render = async (view: (h: EffectHtml.H<string>) => unknown) => {
	const C = EffectHtml.component({ name: "Case", model: Schema.Null, message: Schema.String }).make(
		{
			init: () => null,
			update: {},
			view: (h) => view(h) as never,
		},
	);
	return (await Effect.runPromise(HtmlServer.renderToHtml(C, {}))).html;
};

describe("Ui.Table.view", () => {
	it("draws a Query's rows in its typed columns", async () => {
		const out = await render((h) =>
			Table.view(h, AsyncResult.success(shops), {
				columns: {
					name: "Name",
					plan: (shop) => h.strong.children(shop.plan),
					orders: { header: "Orders", align: "end" },
				},
			}),
		);
		expect(out).toContain(">Name</th>");
		expect(out).toContain("<strong>pro</strong>");
		expect(out).toMatch(/data-align="end"[^>]*>12<|>12</);
		expect(out).not.toContain("ui-table-sort");
	});

	it("asks the Page for a sort, a filter and a page", async () => {
		const out = await render((h) =>
			Table.view(h, AsyncResult.success({ rows: shops, total: 45 }), {
				columns: { name: { header: "Name", sortable: true } },
				state: { sort: "name", page: 2 },
				onChange: (state) => JSON.stringify(state),
				filter: "Search shops",
				pageSize: 20,
			}),
		);
		expect(out).toContain('aria-sort="ascending"');
		expect(out).toContain("ui-table-sort");
		expect(out).toContain('placeholder="Search shops"');
		expect(out).toContain("Page 2 of 3");
	});

	it("shows skeleton rows while loading, and an empty state", async () => {
		const loading = await render((h) =>
			Table.view(h, AsyncResult.initial<ReadonlyArray<Shop>>(true), { columns: { name: "Name" } }),
		);
		expect(loading).toContain("ui-skeleton");
		const none = await render((h) =>
			Table.view(h, AsyncResult.success<ReadonlyArray<Shop>>([]), { columns: { name: "Name" } }),
		);
		expect(none).toContain("Nothing here yet");
	});

	it("gives a Query the args to page on", () => {
		expect(Table.offset({ page: 3 }, 20)).toBe(40);
		expect(
			Schema.decodeUnknownSync(Schema.Struct(Table.payload))({ sort: "name", page: 1 }),
		).toEqual({
			sort: "name",
			page: 1,
		});
	});
});

// A Page that keeps the table's state, the selection and the hidden columns,
// and shows the last message it got.
const Orders = EffectHtml.component({
	name: "Orders",
	model: Schema.Struct({
		last: Schema.String,
		table: Table.state,
		selected: Schema.Array(Schema.String),
		hidden: Schema.Array(Schema.String),
	}),
	message: Schema.String,
}).make({
	init: () => ({ last: "", table: {}, selected: [], hidden: [] }),
	update: ($, message) => ({ ...$.model, ...JSON.parse(message), last: message }),
	view: (h, model) =>
		h.div.children(
			h.output.children(model.last),
			Table.view(h, AsyncResult.success(shops), {
				columns: { name: "Name", plan: { header: "Plan", hideable: false } },
				state: model.table,
				onChange: (table) => JSON.stringify({ table }),
				facets: {
					plan: { label: "Plan", options: [{ value: "pro" }, { value: "free", count: 1 }] },
				},
				select: {
					selected: model.selected,
					onSelect: (selected) => JSON.stringify({ selected }),
					actions: (keys) =>
						h.button.on("click", JSON.stringify({ deleted: keys })).children("Delete"),
				},
				rowActions: (shop) => [
					{ label: "Archive", onSelect: JSON.stringify({ archived: shop.id }) },
				],
				hidden: model.hidden,
				onHide: (hidden) => JSON.stringify({ hidden }),
				density: "compact",
				height: "20rem",
			}),
		),
});

const row = (id: string) => Locator.and(Locator.tag("input"), Locator.attr("value", id));
const out = HtmlLocator.role("status");
// Menu items sit in closed popovers, which role locators skip.
const item = (name: string, exact = true) =>
	Locator.and(Locator.className("ui-menu-item"), Locator.text(name, { exact }));
const scene = (f: (s: HtmlScene.Steps<typeof Orders>) => unknown) =>
	Effect.gen(function* () {
		f(yield* HtmlScene.make(Orders, {}));
	}).pipe(Effect.scoped, Effect.runSync);

describe("Ui.Table.view actions", () => {
	it("draws a row's buttons in a last column that isn't a row key", async () => {
		const out = await render((h) =>
			Table.view(h, AsyncResult.success(shops), {
				columns: { name: "Name" },
				actions: (shop) => (shop.plan === "pro" ? h.button.children(`Remove ${shop.name}`) : null),
			}),
		);
		expect(out.match(/<th\b/g)).toHaveLength(2);
		expect(out).toContain('aria-label="Actions"');
		expect(out).toMatch(/class="ui-table-actions"><button[^>]*>Remove Acme</);
		expect(out).not.toContain("Remove Bolt");
		expect(out).not.toContain("ui-table-row-actions");
	});
});

describe("Ui.Table.view selection, menus and columns", () => {
	it("selects rows one by one and all at once, and clears them from the bulk bar", () =>
		scene((s) =>
			s
				.expect(Locator.className("ui-table-bulk"))
				.toBeAbsent()
				.click(row("b"))
				.expect(out)
				.toHaveText('{"selected":["b"]}')
				.expect(Locator.className("ui-table-bulk-count"))
				.toHaveText("1 selected")
				.expect(HtmlLocator.role("checkbox", { name: "Select all rows" }))
				.toBeChecked(false)
				.click(HtmlLocator.role("checkbox", { name: "Select all rows" }))
				.expect(out)
				.toHaveText('{"selected":["a","b"]}')
				.click(HtmlLocator.role("button", { name: "Delete" }))
				.expect(out)
				.toHaveText('{"deleted":["a","b"]}')
				.click(HtmlLocator.role("button", { name: "Clear" }))
				.expect(out)
				.toHaveText('{"selected":[]}')
				.expect(Locator.className("ui-table-bulk"))
				.toBeAbsent(),
		));

	it("sends a row action's message from the row's menu", () =>
		scene((s) =>
			s
				.click(Locator.inside(Locator.attr("id", "table-row-b"), item("Archive")))
				.expect(out)
				.toHaveText('{"archived":"b"}'),
		));

	it("filters by a facet from page 1, and clears or resets it", () =>
		scene((s) =>
			s
				.click(item("free", false))
				.expect(out)
				.toHaveText('{"table":{"filters":{"plan":["free"]},"page":1}}')
				.expect(item("free", false))
				.toHaveAttribute("aria-checked", "true")
				.expect(Locator.className("ui-table-facet-picked"))
				.toHaveText("free")
				.click(item("Clear filter"))
				.expect(out)
				.toHaveText('{"table":{"page":1}}')
				.click(item("pro"))
				.click(HtmlLocator.role("button", { name: "Reset" }))
				.expect(out)
				.toHaveText('{"table":{"page":1}}'),
		));

	it("hides and shows columns from the columns menu", () =>
		scene((s) =>
			s
				.expect(item("Plan"))
				.toBeAbsent()
				.click(item("Name"))
				.expect(out)
				.toHaveText('{"hidden":["name"]}')
				.expect(HtmlLocator.role("columnheader", { name: "Name" }))
				.toBeAbsent()
				.click(item("Name"))
				.expect(out)
				.toHaveText('{"hidden":[]}'),
		));

	it("draws its density and a scrolling height", () =>
		scene((s) =>
			s
				.expect(Locator.className("ui-table"))
				.toHaveAttribute("data-density", "compact")
				.expect(Locator.className("ui-table-container"))
				.toHaveAttribute("style", "max-block-size: 20rem"),
		));

	it("decodes facet filters in the Query's args", () => {
		expect(Schema.decodeUnknownSync(Table.state)({ filters: { plan: ["pro"] }, page: 1 })).toEqual({
			filters: { plan: ["pro"] },
			page: 1,
		});
		expect(() => Schema.decodeUnknownSync(Table.state)({ filters: { plan: "pro" } })).toThrow();
	});
});
