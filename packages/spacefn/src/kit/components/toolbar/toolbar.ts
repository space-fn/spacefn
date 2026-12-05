import { el, slot, type Node } from "../../core/node.ts";

export interface ToolbarOptions {
	/** What the bar works on, for screen readers: `Filter orders`. */
	readonly label?: string;
	/** At the start, taking the room there is: a search, facets. */
	readonly filters?: unknown;
	/** At the end: a view menu, an export or new button. */
	readonly actions?: unknown;
}

/**
 * The bar over a table or list: its filters at the start and its actions at
 * the end, wrapping as it narrows. Children go on a row of their own under
 * it, such as the active filters as chips.
 */
export const toolbarNode = (o: ToolbarOptions = {}): Node =>
	el(
		"div",
		{ class: "ui-toolbar", role: "group", "aria-label": o.label },
		o.filters !== undefined && el("div", { class: "ui-toolbar-filters" }, slot(o.filters)),
		o.actions !== undefined && el("div", { class: "ui-toolbar-actions" }, slot(o.actions)),
	);
