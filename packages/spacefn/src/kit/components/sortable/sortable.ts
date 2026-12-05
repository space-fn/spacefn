import { el, iconNode, slot, type Child, type Node } from "../../core/node.ts";

export interface SortableItem {
	/** Sent back in the new order, so keep it stable: a row's id. */
	readonly id: string;
	/** What the item shows. Text or markup. */
	readonly content: unknown;
	/** What screen readers call it as it moves; its text by default. */
	readonly label?: string;
}

export interface SortableListOptions {
	readonly items: ReadonlyArray<SortableItem>;
	/** What the list holds, for screen readers: `Priorities`. */
	readonly label?: string;
	/** Draws a grip to drag each item by, so the rest of it stays free for clicks and text. */
	readonly handle?: boolean;
	/** The hidden input's name, holding the ids in order joined with commas, for a form. */
	readonly name?: string;
}

/** The parts a sortable list and a kanban board share: an item, its grip, the live region. */
export const sortableItemNode = (
	item: SortableItem,
	o: { readonly handle?: boolean | undefined; readonly class?: string },
): Node =>
	el(
		"li",
		{
			class: o.class ? `ui-sortable-item ${o.class}` : "ui-sortable-item",
			"data-id": item.id,
			"data-label": item.label,
			// Without a grip the item itself takes the keys that pick it up.
			tabindex: o.handle ? undefined : "0",
			"aria-roledescription": o.handle ? undefined : "sortable item",
		},
		o.handle &&
			el(
				"button",
				{
					type: "button",
					class: "ui-sortable-handle",
					"aria-label": item.label ? `Move ${item.label}` : "Move",
					"aria-roledescription": "sortable item",
				},
				iconNode("grip-vertical"),
			),
		el("div", { class: "ui-sortable-content" }, slot(item.content)),
	);

/**
 * The hidden input a Page's builder listens on, which the browser script fills
 * with the new order and sends `change` from.
 */
export const sortableValueNode = (o: { readonly name?: string }, value: string): Node =>
	el("input", { type: "hidden", class: "ui-sortable-value", name: o.name, value });

/** The ids in order, as the hidden input holds them. */
export const sortableOrder = (items: ReadonlyArray<SortableItem>): string =>
	items.map((item) => item.id).join(",");

export const sortableStatusNode = (): Node =>
	el("div", { class: "ui-sr-only ui-sortable-status", role: "status", "aria-live": "assertive" });

/**
 * A list whose items are dragged into a new order, or moved with the keys:
 * Space picks the focused item up, the arrows move it, Space drops it and
 * Escape puts it back. The browser script sends `reorder` from the list with
 * `{ id, from, to, order }`, and `input` and `change` from its hidden input.
 * `value` is the hidden input a Page's builder draws, to hear `change` on.
 */
export const sortableListNode = (o: SortableListOptions, value?: Child): Node =>
	el(
		"div",
		{
			class: "ui-sortable",
			"data-sortable": "list",
			"data-handle": o.handle ? "" : undefined,
			"data-controlled": value ? "" : undefined,
		},
		el(
			"ul",
			{ class: "ui-sortable-list", role: "list", "aria-label": o.label },
			o.items.map((item) => sortableItemNode(item, { handle: o.handle })),
		),
		value ?? sortableValueNode(o, sortableOrder(o.items)),
		sortableStatusNode(),
	);
