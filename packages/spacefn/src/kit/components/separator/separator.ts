import { el, type Node } from "../../core/node.ts";

export interface SeparatorOptions {
	readonly orientation?: "horizontal" | "vertical";
}

/** A line between content. */
export const separatorNode = (o: SeparatorOptions = {}): Node =>
	el("div", {
		class: "ui-separator",
		role: "separator",
		"aria-orientation": o.orientation === "vertical" ? "vertical" : undefined,
	});
