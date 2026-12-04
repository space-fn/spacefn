import { el, iconNode, type Node } from "../../core/node.ts";

export interface SpinnerOptions {
	/** What is loading, for screen readers. */
	readonly label?: string;
}

/** A spinning loader icon. */
export const spinnerNode = (o: SpinnerOptions = {}): Node =>
	el(
		"span",
		{ class: "ui-spinner", role: "status", "aria-label": o.label ?? "Loading" },
		iconNode("loader-circle"),
	);
