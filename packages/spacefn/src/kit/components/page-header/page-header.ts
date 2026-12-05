import { el, slot, type Node } from "../../core/node.ts";

export interface PageHeaderOptions {
	readonly title: string;
	/** A line under the title. */
	readonly description?: string;
	/** Above the title, such as a breadcrumb. */
	readonly breadcrumbs?: unknown;
	/** At the title's end, such as a primary button. */
	readonly actions?: unknown;
}

/**
 * The top of a Page: where it sits, its title and a line about it, and its
 * main actions. Children go under it, such as page tabs.
 */
export const pageHeaderNode = (o: PageHeaderOptions): Node =>
	el(
		"header",
		{ class: "ui-page-header" },
		o.breadcrumbs !== undefined &&
			el("div", { class: "ui-page-header-breadcrumbs" }, slot(o.breadcrumbs)),
		el(
			"div",
			{ class: "ui-page-header-row" },
			el(
				"div",
				{ class: "ui-page-header-text" },
				el("h1", { class: "ui-page-header-title" }, o.title),
				o.description !== undefined &&
					el("p", { class: "ui-page-header-description" }, o.description),
			),
			o.actions !== undefined && el("div", { class: "ui-page-header-actions" }, slot(o.actions)),
		),
	);
