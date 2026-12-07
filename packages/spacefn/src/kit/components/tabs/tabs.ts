import { el, slot, type Node } from "../../core/node.ts";
import { kitLocale } from "../../lang.ts";

/** A count after a tab's label, such as how many rows it holds. */
export const tabCountNode = (count: number | string): Node =>
	el(
		"span",
		{ class: "ui-tabs-count" },
		typeof count === "number" ? count.toLocaleString(kitLocale("en")) : count,
	);

export interface TabItem {
	readonly value: string;
	readonly label: string;
	readonly disabled?: boolean;
	/** A count after the label, such as `12` open orders. */
	readonly count?: number | string;
	/** The panel's content. */
	readonly content?: unknown;
}

export interface TabsOptions {
	/** Prefixes the tabs' and panels' ids. */
	readonly id: string;
	readonly items: ReadonlyArray<TabItem>;
	/** The selected tab, the first by default. */
	readonly value?: string;
	readonly label?: string;
}

/**
 * Tabs with every panel drawn and all but the selected one hidden. On a
 * Datastar page, `defineUi()` switches them with clicks and the arrow keys;
 * `Ui.tabs` on a Page runs on `effect/ui/kit`.
 */
export const tabsNode = (o: TabsOptions): Node => {
	const selected = o.value ?? o.items[0]?.value;
	return el(
		"div",
		{ class: "ui-tabs", id: o.id },
		el(
			"div",
			{ class: "ui-tabs-list", role: "tablist", "aria-label": o.label },
			o.items.map((item) =>
				el(
					"button",
					{
						class: "ui-tabs-trigger",
						type: "button",
						role: "tab",
						id: `${o.id}-tab-${item.value}`,
						"aria-controls": `${o.id}-panel-${item.value}`,
						"aria-selected": item.value === selected ? "true" : "false",
						tabindex: item.value === selected ? "0" : "-1",
						disabled: item.disabled,
					},
					item.label,
					item.count !== undefined && tabCountNode(item.count),
				),
			),
		),
		o.items.map((item) =>
			el(
				"div",
				{
					class: "ui-tabs-panel",
					role: "tabpanel",
					id: `${o.id}-panel-${item.value}`,
					"aria-labelledby": `${o.id}-tab-${item.value}`,
					tabindex: "0",
					hidden: item.value !== selected,
				},
				item.content !== undefined && slot(item.content),
			),
		),
	);
};

export interface PageTab {
	readonly href: string;
	readonly label: string;
	readonly current?: boolean;
	/** A count after the label. */
	readonly count?: number | string;
}

/** Tabs that are links, one Page each: the current Page's is marked. */
export const pageTabsNode = (o: {
	readonly items: ReadonlyArray<PageTab>;
	readonly label?: string;
}): Node =>
	el(
		"nav",
		{ class: "ui-page-tabs", "aria-label": o.label },
		o.items.map((item) =>
			el(
				"a",
				{
					class: "ui-page-tabs-link",
					href: item.href,
					"aria-current": item.current ? "page" : undefined,
				},
				item.label,
				item.count !== undefined && tabCountNode(item.count),
			),
		),
	);
