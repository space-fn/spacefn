import { el, slot, type Child, type Node } from "../../core/node.ts";
import {
	sortableItemNode,
	sortableStatusNode,
	sortableValueNode,
	type SortableItem,
} from "./sortable.ts";

export interface KanbanColumn {
	/** Sent back as a move's `from` and `to`: a status, a stage. */
	readonly id: string;
	readonly title: string;
	readonly cards: ReadonlyArray<SortableItem>;
	/** Sits at the end of the column's header: an "add card" button. */
	readonly add?: unknown;
}

export interface KanbanOptions {
	readonly columns: ReadonlyArray<KanbanColumn>;
	/** What the board tracks, for screen readers: `Tasks`. */
	readonly label?: string;
	/** Draws a grip to drag each card by, so the rest of it stays free for clicks and text. */
	readonly handle?: boolean;
}

/** A column's count, for screen readers: `1 card`, `3 cards`. */
export const cardCount = (n: number): string => `${n} ${n === 1 ? "card" : "cards"}`;

const columnNode = (column: KanbanColumn, o: KanbanOptions): Node =>
	el(
		"section",
		{ class: "ui-kanban-column", "data-id": column.id, "aria-label": column.title },
		el(
			"header",
			{ class: "ui-kanban-header" },
			el("h3", { class: "ui-kanban-title" }, column.title),
			el(
				"span",
				{ class: "ui-kanban-count", "aria-label": cardCount(column.cards.length) },
				String(column.cards.length),
			),
			column.add !== undefined && el("div", { class: "ui-kanban-add" }, slot(column.add)),
		),
		el(
			"ul",
			{ class: "ui-sortable-list ui-kanban-cards", role: "list", "aria-label": column.title },
			column.cards.map((card) =>
				sortableItemNode(card, { handle: o.handle, class: "ui-kanban-card" }),
			),
		),
	);

/**
 * Columns of cards that are dragged within and across columns, or moved with
 * the keys: Space picks the focused card up, the arrows move it, Left and Right
 * to the next column, Space drops it and Escape puts it back. The browser
 * script sends `move` from the board with `{ id, from, to, index }`, and
 * `input` and `change` from its hidden input, which then holds that as JSON.
 * `value` is the hidden input a Page's builder draws, to hear `change` on.
 */
export const kanbanNode = (o: KanbanOptions, value?: Child): Node =>
	el(
		"div",
		{
			class: "ui-kanban",
			role: "group",
			"aria-label": o.label,
			"data-sortable": "board",
			"data-handle": o.handle ? "" : undefined,
			"data-controlled": value ? "" : undefined,
		},
		o.columns.map((column) => columnNode(column, o)),
		value ?? sortableValueNode({}, ""),
		sortableStatusNode(),
	);
