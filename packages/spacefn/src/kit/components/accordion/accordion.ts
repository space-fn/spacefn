import { el, iconNode, slot, type Node } from "../../core/node.ts";

export interface AccordionItem {
	readonly title: string;
	readonly content: unknown;
	readonly open?: boolean;
}

export interface AccordionOptions {
	readonly items: ReadonlyArray<AccordionItem>;
	/** One open at a time, by a shared `<details name>`; all can open when `multiple`. */
	readonly name?: string;
	readonly multiple?: boolean;
}

/** Sections that open one at a time: native `<details>`, so they need no script. */
export const accordionNode = (o: AccordionOptions): Node =>
	el(
		"div",
		{ class: "ui-accordion" },
		o.items.map((item) =>
			el(
				"details",
				{
					class: "ui-accordion-item",
					name: o.multiple ? undefined : (o.name ?? "accordion"),
					open: item.open,
				},
				el("summary", { class: "ui-accordion-trigger" }, item.title, iconNode("chevron-down")),
				el("div", { class: "ui-accordion-content" }, slot(item.content)),
			),
		),
	);

export interface CollapsibleOptions {
	readonly title: string;
	readonly open?: boolean;
}

/** One section that opens and closes, a native `<details>`. Its children are the content. */
export const collapsibleNode = (o: CollapsibleOptions): Node =>
	el(
		"details",
		{ class: "ui-collapsible", open: o.open },
		el("summary", { class: "ui-collapsible-trigger" }, o.title, iconNode("chevrons-up-down")),
	);
