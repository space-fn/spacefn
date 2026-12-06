import { el, iconNode, type Node } from "../../core/node.ts";
import { kitText } from "../../lang.ts";

export interface PaginationOptions {
	/** The current page, from 1. */
	readonly page: number;
	readonly pages: number;
	/** The link to a page. */
	readonly href: (page: number) => string;
}

/** The pages to list: the first, the last, and two either side of the current one, with gaps. */
export const pageWindow = (page: number, pages: number): ReadonlyArray<number | "gap"> => {
	const out: Array<number | "gap"> = [];
	for (let n = 1; n <= pages; n++) {
		if (n === 1 || n === pages || Math.abs(n - page) <= 1) out.push(n);
		else if (out.at(-1) !== "gap") out.push("gap");
	}
	return out;
};

const step = (label: string, icon: string, href: string | undefined, rel: string) =>
	el(
		"a",
		{
			class: "ui-pagination-link ui-pagination-step",
			href,
			rel,
			"aria-disabled": href === undefined ? "true" : undefined,
		},
		rel === "prev" && iconNode(icon),
		el("span", {}, label),
		rel === "next" && iconNode(icon),
	);

/** Links to the pages of a list. */
export const paginationNode = (o: PaginationOptions): Node =>
	el(
		"nav",
		{ class: "ui-pagination", "aria-label": kitText("pagination.label") },
		el(
			"ul",
			{ class: "ui-pagination-list" },
			el(
				"li",
				{},
				step(
					kitText("pagination.previous"),
					"chevron-left",
					o.page > 1 ? o.href(o.page - 1) : undefined,
					"prev",
				),
			),
			pageWindow(o.page, o.pages).map((n) =>
				el(
					"li",
					{},
					n === "gap"
						? el("span", { class: "ui-pagination-gap", "aria-hidden": "true" }, "…")
						: el(
								"a",
								{
									class: "ui-pagination-link",
									href: o.href(n),
									"aria-current": n === o.page ? "page" : undefined,
								},
								String(n),
							),
				),
			),
			el(
				"li",
				{},
				step(
					kitText("pagination.next"),
					"chevron-right",
					o.page < o.pages ? o.href(o.page + 1) : undefined,
					"next",
				),
			),
		),
	);
