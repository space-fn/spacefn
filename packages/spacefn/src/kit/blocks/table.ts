/**
 * `Ui.table(h, h.queries.<name>, { columns })`: a Query's rows as a table.
 * Its columns are typed from the Query's result, and sorting, filtering and
 * paging are messages for the Page, which puts them in the Query's payload,
 * so the server does them. A `refreshOn` Query re-runs when its Events are
 * dispatched, and the table draws the new rows, keeping the old ones while
 * it waits.
 *
 * ```ts
 * export const ListShops = Query.make("ListShops", {
 *   payload: Table.payload,
 *   success: Table.page(Shop),
 *   ...
 * });
 * // In the Page:
 * queries: { shops: { query: ListShops, args: ({ model }) => model.table } },
 * view: (h, model) =>
 *   Ui.table(h, h.queries.shops, {
 *     columns: { name: { header: "Name", sortable: true }, plan: (shop) => Ui.badge(h).children(shop.plan) },
 *     state: model.table,
 *     onChange: (table) => Message.Table({ table }),
 *   }),
 * ```
 */
import { Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import type { View } from "effect/ui";

import * as Ui from "../builders.ts";
import type { H } from "../core/effect.ts";

/** What the table asks the server for: a sort, a filter and a page. */
export const TableArgs = Schema.Struct({
	sort: Schema.optionalKey(Schema.String),
	desc: Schema.optionalKey(Schema.Boolean),
	q: Schema.optionalKey(Schema.String),
	page: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
});
export type TableArgs = typeof TableArgs.Type;

/** A page of rows and how many there are in all. */
export const TablePage = <S extends Schema.Top>(row: S) =>
	Schema.Struct({ rows: Schema.Array(row), total: Schema.Int });
export interface TablePage<Row> {
	readonly rows: ReadonlyArray<Row>;
	readonly total: number;
}

/** For a Query that a table draws: `payload: Table.payload`, `success: Table.page(Row)`. */
export const Table = {
	payload: TableArgs.fields,
	page: TablePage,
	/** The rows to skip for `args.page`, for the Query's handler. */
	offset: (args: TableArgs, pageSize: number) => ((args.page ?? 1) - 1) * pageSize,
} as const;

/** One column: its header, how a row's cell draws, and whether it sorts. */
export interface TableColumn<Row, M> {
	readonly header: string;
	readonly cell?: (row: Row) => View.Content<M> | string;
	/** A header button that asks the server to sort by this column. */
	readonly sortable?: boolean;
	readonly align?: "start" | "end";
}

export type TableColumns<Row, M> = {
	readonly [K in keyof Row & string]?:
		| string
		| ((row: Row) => View.Content<M> | string)
		| TableColumn<Row, M>;
};

export interface TableBlockOptions<Row, M> {
	readonly columns: TableColumns<Row, M>;
	/** The sort, filter and page the Page keeps and passes to the Query. */
	readonly state?: TableArgs;
	/** The new sort, filter or page, for the Page to keep. Without it the table only shows. */
	readonly onChange?: (state: TableArgs) => M;
	/** The rows a page holds, for the pager. Default 20. */
	readonly pageSize?: number;
	/** A search box over the rows, with this placeholder. */
	readonly filter?: string;
	/** Tells a row apart, for the renderer. Default the row's `id`, else its index. */
	readonly key?: (row: Row) => string;
	/** What an empty result says. */
	readonly empty?: string;
	readonly caption?: string;
}

const text = (value: unknown) =>
	value === undefined || value === null
		? ""
		: typeof value === "string"
			? value
			: typeof value === "number" || typeof value === "boolean" || typeof value === "bigint"
				? String(value)
				: value instanceof Date
					? value.toLocaleDateString()
					: JSON.stringify(value);

type Column<Row, M> = TableColumn<Row, M> & { readonly key: string };

const columnsOf = <Row, M>(columns: TableColumns<Row, M>): ReadonlyArray<Column<Row, M>> =>
	Object.entries(columns).flatMap(([key, column]): ReadonlyArray<Column<Row, M>> =>
		column === undefined
			? []
			: [
					typeof column === "string"
						? { key, header: column }
						: typeof column === "function"
							? { key, header: key, cell: column as (row: Row) => View.Content<M> | string }
							: { key, ...(column as TableColumn<Row, M>) },
				],
	);

/** A table of a Query's rows: an array, or a {@link TablePage} when it pages. */
export const table = <Row, E, M>(
	h: H<M>,
	result: AsyncResult.AsyncResult<ReadonlyArray<Row> | TablePage<Row>, E>,
	o: TableBlockOptions<Row, M>,
) => {
	const state = o.state ?? {};
	const columns = columnsOf(o.columns);
	const loaded = Option.getOrUndefined(AsyncResult.value(result));
	const rows = loaded === undefined ? undefined : "rows" in loaded ? loaded.rows : loaded;
	const total = loaded !== undefined && "total" in loaded ? loaded.total : undefined;
	const pageSize = o.pageSize ?? 20;
	const page = state.page ?? 1;
	const pages = total === undefined ? 1 : Math.max(1, Math.ceil(total / pageSize));
	const change = o.onChange;

	const head = Ui.tableHeader(h).children(
		Ui.tableRow(h).children(
			...columns.map((column) => {
				const sorted = state.sort === column.key;
				const th = Ui.tableHead(h).attrs({
					scope: "col",
					"data-align": column.align === "end" ? "end" : undefined,
					"aria-sort": sorted ? (state.desc ? "descending" : "ascending") : undefined,
				});
				if (!column.sortable || !change) return th.children(column.header);
				const next: TableArgs = {
					...state,
					sort: column.key,
					desc: sorted ? !state.desc : false,
					page: 1,
				};
				return th.children(
					h.button
						.class("ui-table-sort")
						.attrs({ type: "button" })
						.on("click", change(next))
						.children(
							column.header,
							Ui.icon(h, sorted ? (state.desc ? "arrow-down" : "arrow-up") : "chevrons-up-down", {
								"aria-hidden": "true",
							}),
						),
				);
			}),
		),
	);

	const body =
		rows === undefined
			? AsyncResult.isFailure(result)
				? null
				: Ui.tableBody(h).children(
						...[0, 1, 2].map(() =>
							Ui.tableRow(h).children(
								...columns.map(() => Ui.tableCell(h).children(Ui.skeleton(h))),
							),
						),
					)
			: Ui.tableBody(h).children(
					...rows.map((row, index) =>
						Ui.tableRow(h)
							.key(o.key?.(row) ?? text((row as { id?: unknown }).id) ?? String(index))
							.children(
								...columns.map((column) =>
									Ui.tableCell(h)
										.attrs({ "data-align": column.align === "end" ? "end" : undefined })
										.children(
											column.cell
												? column.cell(row)
												: text((row as Record<string, unknown>)[column.key]),
										),
								),
							),
					),
				);

	return h.div
		.class("ui-table-block")
		.attrs({ "aria-busy": AsyncResult.isWaiting(result) ? "true" : undefined })
		.children(
			o.filter !== undefined && change
				? h.input
						.class("ui-input", "ui-table-filter")
						.attrs({ type: "search", placeholder: o.filter, "aria-label": o.filter })
						.value(state.q ?? "")
						.on("input", ({ value }) => change({ ...state, q: value, page: 1 }))
				: null,
			AsyncResult.isFailure(result)
				? Ui.alert(h, { variant: "destructive" })
						.attrs({ role: "alert" })
						.children(Ui.alertDescription(h).children("The rows didn't load."))
				: null,
			Ui.tableContainer(h).children(
				Ui.tableRoot(h).children(
					o.caption ? Ui.tableCaption(h).children(o.caption) : null,
					head,
					body,
				),
			),
			rows !== undefined && rows.length === 0
				? Ui.empty(h).children(
						Ui.emptyTitle(h).children(o.empty ?? (state.q ? "No matches" : "Nothing here yet")),
					)
				: null,
			total !== undefined && pages > 1 && change
				? h.nav
						.class("ui-table-pager")
						.attrs({ "aria-label": "Pages" })
						.children(
							h.span.attrs({ "aria-live": "polite" }).children(`Page ${page} of ${pages}`),
							Ui.button(h, { variant: "outline", size: "sm" })
								.attrs({ disabled: page <= 1 ? "" : undefined })
								.on("click", change({ ...state, page: page - 1 }))
								.children("Previous"),
							Ui.button(h, { variant: "outline", size: "sm" })
								.attrs({ disabled: page >= pages ? "" : undefined })
								.on("click", change({ ...state, page: page + 1 }))
								.children("Next"),
						)
				: null,
		);
};
