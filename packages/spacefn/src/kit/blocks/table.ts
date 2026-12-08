/**
 * `Ui.Table.view(h, h.queries.<name>, { columns })`: a Query's rows as a table.
 * Its columns are typed from the Query's result, and sorting, searching,
 * filtering and paging are messages for the Page, which puts them in the
 * Query's payload, so the server does them. Rows can be selected for bulk
 * actions, each row can have buttons and a menu, and columns can be hidden. A `refreshOn` Query re-runs when its Events are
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
 *   Ui.Table.view(h, h.queries.shops, {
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
import type { IconName } from "../icons/names.ts";
import { kitText, pageLocale } from "../lang.ts";

/** What the table asks the server for: a sort, a search, filters and a page. */
const args = Schema.Struct({
	sort: Schema.optionalKey(Schema.String),
	desc: Schema.optionalKey(Schema.Boolean),
	q: Schema.optionalKey(Schema.String),
	/** The values each faceted column keeps, by its key. */
	filters: Schema.optionalKey(Schema.Record(Schema.String, Schema.Array(Schema.String))),
	page: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
});
export type TableArgs = typeof args.Type;

/** A page of rows and how many there are in all. */
const pageOf = <S extends Schema.Top>(row: S) =>
	Schema.Struct({ rows: Schema.Array(row), total: Schema.Int });
export interface TablePage<Row> {
	readonly rows: ReadonlyArray<Row>;
	readonly total: number;
}

/** One column: its header, how a row's cell draws, and whether it sorts. */
export interface TableColumn<Row, M> {
	readonly header: string;
	readonly cell?: (row: Row) => View.Content<M> | string;
	/** A header button that asks the server to sort by this column. */
	readonly sortable?: boolean;
	readonly align?: "start" | "end";
	/** Whether the columns menu can hide it. Default true. */
	readonly hideable?: boolean;
	/** Stays in view as the table scrolls sideways. For the first column. */
	readonly sticky?: boolean;
}

export type TableColumns<Row, M> = {
	readonly [K in keyof Row & string]?:
		| string
		| ((row: Row) => View.Content<M> | string)
		| TableColumn<Row, M>;
};

/** An item in a row's menu. */
export interface TableRowAction<M> {
	readonly label: string;
	readonly onSelect: M;
	readonly icon?: IconName;
	readonly variant?: "default" | "destructive";
	readonly disabled?: boolean;
	/** A line above it. */
	readonly separated?: boolean;
}

/** A filter over one column: the values it can keep, which the server applies. */
export interface TableFacet {
	readonly label: string;
	readonly options: ReadonlyArray<{
		readonly value: string;
		readonly label?: string;
		/** How many rows have it, shown beside it. */
		readonly count?: number;
	}>;
}

/** Rows picked by their key, for bulk actions. */
export interface TableSelection<M> {
	readonly selected: ReadonlyArray<string>;
	readonly onSelect: (keys: ReadonlyArray<string>) => M;
	/** What can be done with them, in the bar that shows while any are. */
	readonly actions?: (keys: ReadonlyArray<string>) => View.Content<M>;
}

export interface TableBlockOptions<Row, M> {
	readonly columns: TableColumns<Row, M>;
	/** The sort, search, filters and page the Page keeps and passes to the Query. */
	readonly state?: TableArgs;
	/** The new sort, search, filters or page, for the Page to keep. Without it the table only shows. */
	readonly onChange?: (state: TableArgs) => M;
	/** The rows a page holds, for the pager. Default 20. */
	readonly pageSize?: number;
	/** A search box over the rows, with this placeholder. */
	readonly filter?: string;
	/** Filters by column, each a button and a menu of values, kept in `state.filters`. */
	readonly facets?: { readonly [K in keyof Row & string]?: TableFacet };
	/** Tells a row apart, for the renderer and the selection. Default the row's `id`, else its index. */
	readonly key?: (row: Row) => string;
	/** A box on each row and one in the header, and a bar of bulk actions. */
	readonly select?: TableSelection<M>;
	/** Buttons at each row's end, such as "Remove", before the `rowActions` menu if both. */
	readonly actions?: (row: Row) => View.Input<M>;
	/** A "…" menu at each row's end. */
	readonly rowActions?: (row: Row) => ReadonlyArray<TableRowAction<M>>;
	/** The keys of the columns hidden. */
	readonly hidden?: ReadonlyArray<string>;
	/** A columns menu that shows and hides them; the Page keeps `hidden`. */
	readonly onHide?: (hidden: ReadonlyArray<string>) => M;
	/** How tightly the rows sit. */
	readonly density?: "compact" | "default" | "comfortable";
	/** The table's most height, such as `"24rem"`; past it the rows scroll under a header that stays. */
	readonly height?: string;
	/** Names its menus apart when a Page has two tables. Default `"table"`. */
	readonly id?: string;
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
					? value.toLocaleDateString(pageLocale())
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

/** An id from a key, without the spaces an id can't hold. */
const idOf = (...parts: ReadonlyArray<string>) => parts.join("-").replace(/\s+/g, "_");

const without = <A>(list: ReadonlyArray<A>, drop: ReadonlyArray<A>) =>
	list.filter((item) => !drop.includes(item));

/** A table of a Query's rows: an array, or a {@link TablePage} when it pages. */
const view = <Row, E, M>(
	h: H<M>,
	result: AsyncResult.AsyncResult<ReadonlyArray<Row> | TablePage<Row>, E>,
	o: TableBlockOptions<Row, M>,
) => {
	const state = o.state ?? {};
	const id = o.id ?? "table";
	const all = columnsOf(o.columns);
	const hidden = o.hidden ?? [];
	const columns = all.filter((column) => !hidden.includes(column.key));
	const loaded = Option.getOrUndefined(AsyncResult.value(result));
	const rows = loaded === undefined ? undefined : "rows" in loaded ? loaded.rows : loaded;
	const total = loaded !== undefined && "total" in loaded ? loaded.total : undefined;
	const pageSize = o.pageSize ?? 20;
	const page = state.page ?? 1;
	const pages = total === undefined ? 1 : Math.max(1, Math.ceil(total / pageSize));
	const change = o.onChange;
	const select = o.select;
	const keyOf = (row: Row, index: number) => {
		const own = (row as { id?: unknown }).id;
		return o.key?.(row) ?? (own === undefined || own === null ? String(index) : text(own));
	};
	const keys = rows?.map(keyOf) ?? [];
	const trailing = o.actions !== undefined || o.rowActions !== undefined;
	const picked = select ? keys.filter((key) => select.selected.includes(key)) : [];
	const align = (column: Column<Row, M>) => ({
		"data-align": column.align === "end" ? "end" : undefined,
		"data-sticky": column.sticky ? "" : undefined,
	});

	const sortHeader = (column: Column<Row, M>) => {
		const sorted = state.sort === column.key;
		const th = Ui.tableHead(h).attrs({
			...align(column),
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
					Ui.icon(h, sorted ? (state.desc ? "arrow-down" : "arrow-up") : "chevrons-up-down"),
				),
		);
	};

	const selectAll = select
		? Ui.tableSelectCell(h, { head: true }).children(
				Ui.tableSelect(h, { all: true })
					.attrs({ disabled: keys.length === 0 ? "" : undefined })
					.checked(keys.length > 0 && picked.length === keys.length)
					.prop("indeterminate", picked.length > 0 && picked.length < keys.length)
					.on("change", ({ checked }) =>
						select.onSelect(
							checked
								? [...without(select.selected, keys), ...keys]
								: without(select.selected, keys),
						),
					),
			)
		: null;

	const head = Ui.tableHeader(h).children(
		Ui.tableRow(h).children(
			selectAll,
			...columns.map(sortHeader),
			trailing ? Ui.tableHead(h).attrs({ "aria-label": kitText("table.actions") }) : null,
		),
	);

	const rowMenu = (row: Row, key: string) => {
		const actions = o.rowActions?.(row) ?? [];
		const menu = idOf(id, "row", key);
		return [
			Ui.tableRowActions(h, { id: menu }),
			Ui.dropdown(h, { id: menu, label: kitText("table.rowActions") }).children(
				...actions.flatMap((action) => [
					action.separated ? Ui.menuSeparator(h) : null,
					Ui.menuItem(h, {
						...(action.variant ? { variant: action.variant } : {}),
						...(action.disabled ? { disabled: true } : {}),
					})
						.on("click", action.onSelect)
						.children(action.icon ? Ui.icon(h, action.icon) : null, action.label),
				]),
			),
		];
	};
	const actionsCell = (row: Row, key: string) =>
		Ui.tableCell(h)
			.attrs({ "data-align": "end" })
			.children(
				o.actions ? h.div.class("ui-table-actions").children(o.actions(row)) : null,
				...(o.rowActions ? rowMenu(row, key) : []),
			);

	const width = columns.length + (select ? 1 : 0) + (trailing ? 1 : 0);
	const body =
		rows === undefined
			? AsyncResult.isFailure(result)
				? null
				: Ui.tableBody(h).children(
						...[0, 1, 2].map(() =>
							Ui.tableRow(h).children(
								...Array.from({ length: width }, () => Ui.tableCell(h).children(Ui.skeleton(h))),
							),
						),
					)
			: Ui.tableBody(h).children(
					...rows.map((row, index) => {
						const key = keys[index]!;
						const on = select?.selected.includes(key) ?? false;
						return Ui.tableRow(h)
							.key(key)
							.attrs({ "aria-selected": select ? (on ? "true" : "false") : undefined })
							.children(
								select
									? Ui.tableSelectCell(h).children(
											Ui.tableSelect(h, { value: key })
												.checked(on)
												.on("change", ({ checked }) =>
													select.onSelect(
														checked
															? [...without(select.selected, [key]), key]
															: without(select.selected, [key]),
													),
												),
										)
									: null,
								...columns.map((column) =>
									Ui.tableCell(h)
										.attrs(align(column))
										.children(
											column.cell
												? column.cell(row)
												: text((row as Record<string, unknown>)[column.key]),
										),
								),
								trailing ? actionsCell(row, key) : null,
							);
					}),
				);

	const filters = state.filters ?? {};
	const facet = (key: string, f: TableFacet) => {
		const kept = filters[key] ?? [];
		const menu = idOf(id, "facet", key);
		const keep = (values: ReadonlyArray<string>): TableArgs => {
			const { [key]: _, ...rest } = filters;
			const next = values.length === 0 ? rest : { ...rest, [key]: values };
			const { filters: _f, ...others } = state;
			return { ...others, ...(Object.keys(next).length > 0 ? { filters: next } : {}), page: 1 };
		};
		return [
			Ui.tableFacet(h, {
				id: menu,
				label: f.label,
				selected: f.options
					.filter((option) => kept.includes(option.value))
					.map((option) => option.label ?? option.value),
			}),
			Ui.dropdown(h, { id: menu, label: f.label }).children(
				...f.options.map((option) => {
					const on = kept.includes(option.value);
					return Ui.menuItem(h, { checked: on })
						.on(
							"click",
							change!(keep(on ? without(kept, [option.value]) : [...kept, option.value])),
						)
						.children(
							option.label ?? option.value,
							option.count === undefined ? null : Ui.menuShortcut(h).children(String(option.count)),
						);
				}),
				...(kept.length > 0
					? [
							Ui.menuSeparator(h),
							Ui.menuItem(h)
								.on("click", change!(keep([])))
								.children(kitText("table.clearFilter")),
						]
					: []),
			),
		];
	};
	const facets = change
		? Object.entries(o.facets ?? {}).flatMap(([key, f]) =>
				f === undefined ? [] : facet(key, f as TableFacet),
			)
		: [];
	const filtered = (state.q ?? "") !== "" || Object.keys(filters).length > 0;
	const reset = () => {
		const { q: _q, filters: _f, ...rest } = state;
		return { ...rest, page: 1 };
	};

	const columnsMenu = o.onHide
		? (() => {
				const onHide = o.onHide;
				const menu = idOf(id, "columns");
				return [
					Ui.tableColumns(h, { id: menu }),
					Ui.dropdown(h, { id: menu, label: kitText("table.columns") }).children(
						...all
							.filter((column) => column.hideable !== false)
							.map((column) => {
								const shown = !hidden.includes(column.key);
								return Ui.menuItem(h, { checked: shown })
									.on(
										"click",
										onHide(shown ? [...hidden, column.key] : without(hidden, [column.key])),
									)
									.children(column.header);
							}),
					),
				];
			})()
		: [];

	const search =
		o.filter !== undefined && change
			? h.input
					.class("ui-input", "ui-table-filter")
					.attrs({ type: "search", placeholder: o.filter, "aria-label": o.filter })
					.value(state.q ?? "")
					.on("input", ({ value }) => change({ ...state, q: value, page: 1 }))
			: null;
	const toolbar =
		search || facets.length > 0 || columnsMenu.length > 0
			? Ui.tableToolbar(h).children(
					search,
					...facets,
					filtered && change && facets.length > 0
						? Ui.button(h, { variant: "ghost", size: "sm" })
								.on("click", change(reset()))
								.children("Reset", Ui.icon(h, "x"))
						: null,
					...columnsMenu,
				)
			: null;

	const selected = select?.selected ?? [];
	const bulk =
		select && selected.length > 0
			? Ui.tableBulk(h, { count: selected.length }).children(
					select.actions?.(selected) ?? null,
					Ui.button(h, { variant: "ghost", size: "sm" })
						.on("click", select.onSelect([]))
						.children(kitText("table.clear")),
				)
			: null;

	return Ui.tableBlock(h)
		.attrs({ "aria-busy": AsyncResult.isWaiting(result) ? "true" : undefined })
		.children(
			toolbar,
			bulk,
			AsyncResult.isFailure(result)
				? Ui.alert(h, { variant: "destructive" })
						.attrs({ role: "alert" })
						.children(Ui.alertDescription(h).children("The rows didn't load."))
				: null,
			Ui.tableContainer(h)
				.attrs({ style: o.height ? `max-block-size: ${o.height}` : undefined })
				.children(
					Ui.tableRoot(h)
						.attrs({
							"data-density": o.density && o.density !== "default" ? o.density : undefined,
						})
						.children(o.caption ? Ui.tableCaption(h).children(o.caption) : null, head, body),
				),
			rows !== undefined && rows.length === 0
				? Ui.empty(h).children(
						Ui.emptyTitle(h).children(o.empty ?? (filtered ? "No matches" : "Nothing here yet")),
					)
				: null,
			total !== undefined && pages > 1 && change
				? h.nav
						.class("ui-table-pager")
						.attrs({ "aria-label": kitText("pagination.pages") })
						.children(
							h.span.attrs({ "aria-live": "polite" }).children(`Page ${page} of ${pages}`),
							Ui.button(h, { variant: "outline", size: "sm" })
								.attrs({ disabled: page <= 1 ? "" : undefined })
								.on("click", change({ ...state, page: page - 1 }))
								.children(kitText("pagination.previous")),
							Ui.button(h, { variant: "outline", size: "sm" })
								.attrs({ disabled: page >= pages ? "" : undefined })
								.on("click", change({ ...state, page: page + 1 }))
								.children(kitText("pagination.next")),
						)
				: null,
		);
};

/**
 * The table block: `Table.view(h, result, options)` draws it, and a Query it
 * draws takes `payload: Table.payload` and `success: Table.page(Row)`.
 */
export const Table = {
	view,
	/** What the Page keeps in its Model and the Query takes as its payload. */
	state: args,
	payload: args.fields,
	page: pageOf,
	/** The rows to skip for `state.page`, for the Query's handler. */
	offset: (state: TableArgs, pageSize: number) => ((state.page ?? 1) - 1) * pageSize,
} as const;
