import { el, slot, type Node } from "../../core/node.ts";

export interface DescriptionItem {
	readonly term: string;
	/** Text, or markup such as a badge or a link. */
	readonly detail: unknown;
}

export interface DescriptionListOptions {
	readonly items: ReadonlyArray<DescriptionItem>;
	/** Terms beside their details, or above them. Beside by default; above on a narrow screen. */
	readonly orientation?: "horizontal" | "vertical";
}

/** Labelled facts about one thing, as on a record's detail page: a `<dl>`. */
export const descriptionListNode = (o: DescriptionListOptions): Node =>
	el(
		"dl",
		{ class: "ui-description-list", "data-orientation": o.orientation ?? "horizontal" },
		o.items.map((item) =>
			el(
				"div",
				{ class: "ui-description-item" },
				el("dt", {}, item.term),
				el("dd", {}, slot(item.detail)),
			),
		),
	);
