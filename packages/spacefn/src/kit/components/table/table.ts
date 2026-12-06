import { el, iconNode, type Node } from "../../core/node.ts";
import { kitText } from "../../lang.ts";

/** A box that scrolls sideways on a narrow screen, around a table. */
export const tableContainerNode = (): Node => el("div", { class: "ui-table-container" });
/** A table. Its rows go in `tableHeader` and `tableBody`; put it in a `tableContainer`. */
export const tableRootNode = (): Node => el("table", { class: "ui-table" });
export const tableCaptionNode = (): Node => el("caption", { class: "ui-table-caption" });
export const tableHeaderNode = (): Node => el("thead", { class: "ui-table-header" });
export const tableBodyNode = (): Node => el("tbody", { class: "ui-table-body" });
export const tableFooterNode = (): Node => el("tfoot", { class: "ui-table-footer" });
export const tableRowNode = (): Node => el("tr", { class: "ui-table-row" });
export const tableHeadNode = (): Node => el("th", { class: "ui-table-head", scope: "col" });
export const tableCellNode = (): Node => el("td", { class: "ui-table-cell" });

/** A table with its toolbar, bulk bar and pager, which `defineUi()` keeps in step. */
export const tableBlockNode = (): Node => el("div", { class: "ui-table-block" });

/** The bar over a table: its search, filters and the menu of its columns. */
export const tableToolbarNode = (): Node => el("div", { class: "ui-table-toolbar" });

export interface TableBulkOptions {
	/** How many rows are selected. The bar hides while none are. */
	readonly count?: number;
}

/** What to do with the selected rows: how many there are, then the actions given as children. */
export const tableBulkNode = (o: TableBulkOptions = {}): Node => {
	const count = o.count ?? 0;
	return el(
		"div",
		{
			class: "ui-table-bulk",
			role: "group",
			"aria-label": kitText("table.selectedRows"),
			hidden: count === 0,
		},
		el("span", { class: "ui-table-bulk-count", "aria-live": "polite" }, `${count} selected`),
	);
};

export interface TableSelectOptions {
	/** The box in the header, which selects every row or none. */
	readonly all?: boolean;
	/** The row's key, which a form sends under `name`. */
	readonly value?: string;
	readonly name?: string;
	readonly checked?: boolean;
	/** Its accessible name. Default "Select all rows" or "Select row". */
	readonly label?: string;
}

/** A row's selection box, or the header's for every row. */
export const tableSelectNode = (o: TableSelectOptions = {}): Node =>
	el("input", {
		class: o.all ? "ui-checkbox ui-table-select-all" : "ui-checkbox ui-table-select",
		type: "checkbox",
		name: o.name,
		value: o.value,
		checked: o.checked,
		"aria-label": o.label ?? (o.all ? "Select all rows" : "Select row"),
	});

/** The cell, or header cell, that holds a selection box. */
export const tableSelectCellNode = (o: { readonly head?: boolean } = {}): Node =>
	o.head
		? el("th", { class: "ui-table-head ui-table-select-cell", scope: "col" })
		: el("td", { class: "ui-table-cell ui-table-select-cell" });

/** The "…" button that opens a row's menu `id` (a `dropdown`). */
export const tableRowActionsNode = (o: { readonly id: string; readonly label?: string }): Node =>
	el(
		"button",
		{
			class: "ui-button ui-table-row-actions",
			"data-variant": "ghost",
			"data-size": "icon",
			type: "button",
			popovertarget: o.id,
			"aria-haspopup": "menu",
			"aria-label": o.label ?? kitText("table.rowActions"),
		},
		iconNode("ellipsis"),
	);

export interface TableFacetOptions {
	/** The menu (a `dropdown`) of the facet's options. */
	readonly id: string;
	readonly label: string;
	/** The labels of the options picked. */
	readonly selected?: ReadonlyArray<string>;
}

/** A filter's button, which shows what it keeps; its `dropdown` holds checkbox items. */
export const tableFacetNode = (o: TableFacetOptions): Node => {
	const selected = o.selected ?? [];
	return el(
		"button",
		{
			class: "ui-button ui-table-facet",
			"data-variant": "outline",
			"data-size": "sm",
			type: "button",
			popovertarget: o.id,
			"aria-haspopup": "menu",
		},
		iconNode("circle-plus"),
		o.label,
		...(selected.length === 0
			? []
			: [
					el(
						"span",
						{ class: "ui-table-facet-picked" },
						...(selected.length > 2
							? [
									el(
										"span",
										{ class: "ui-badge", "data-variant": "secondary" },
										`${selected.length} selected`,
									),
								]
							: selected.map((label) =>
									el("span", { class: "ui-badge", "data-variant": "secondary" }, label),
								)),
					),
				]),
	);
};

/** The button that opens the menu (a `dropdown`) of which columns show. */
export const tableColumnsNode = (o: { readonly id: string; readonly label?: string }): Node =>
	el(
		"button",
		{
			class: "ui-button ui-table-columns",
			"data-variant": "outline",
			"data-size": "sm",
			type: "button",
			popovertarget: o.id,
			"aria-haspopup": "menu",
		},
		iconNode("settings-2"),
		o.label ?? kitText("table.columns"),
	);
