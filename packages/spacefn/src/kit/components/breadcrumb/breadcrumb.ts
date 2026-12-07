import { el, iconNode, type Node } from "../../core/node.ts";
import { kitText } from "../../lang.ts";

export interface Crumb {
	readonly label: string;
	/** Left off for the current Page, the last. */
	readonly href?: string;
}

/** Where a Page sits: links to its parents, then its own name. */
export const breadcrumbNode = (o: { readonly items: ReadonlyArray<Crumb> }): Node =>
	el(
		"nav",
		{ class: "ui-breadcrumb", "aria-label": kitText("breadcrumb.label") },
		el(
			"ol",
			{ class: "ui-breadcrumb-list" },
			o.items.map((item, index) => [
				index > 0 &&
					el(
						"li",
						{ class: "ui-breadcrumb-separator", role: "presentation", "aria-hidden": "true" },
						iconNode("chevron-right"),
					),
				el(
					"li",
					{ class: "ui-breadcrumb-item" },
					item.href !== undefined && index < o.items.length - 1
						? el("a", { class: "ui-breadcrumb-link", href: item.href }, item.label)
						: el("span", { class: "ui-breadcrumb-page", "aria-current": "page" }, item.label),
				),
			]),
		),
	);
