import { Effect, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Html as EffectHtml, HtmlServer } from "effect/ui/html";
import { describe, expect, it } from "vitest";

import { Table, table } from "../../src/kit/blocks/table.ts";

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

describe("Ui.table", () => {
	it("draws a Query's rows in its typed columns", async () => {
		const out = await render((h) =>
			table(h, AsyncResult.success(shops), {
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
			table(h, AsyncResult.success({ rows: shops, total: 45 }), {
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
			table(h, AsyncResult.initial<ReadonlyArray<Shop>>(true), { columns: { name: "Name" } }),
		);
		expect(loading).toContain("ui-skeleton");
		const none = await render((h) =>
			table(h, AsyncResult.success<ReadonlyArray<Shop>>([]), { columns: { name: "Name" } }),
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
