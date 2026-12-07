import { el, type Node } from "../../core/node.ts";

export interface ProgressOptions {
	/** Leave it out for an indeterminate bar. */
	readonly value?: number;
	readonly max?: number;
	readonly label?: string;
}

/** A progress bar, the native `<progress>`. */
export const progressNode = (o: ProgressOptions = {}): Node =>
	el("progress", {
		class: "ui-progress",
		value: o.value,
		max: o.max ?? 100,
		"aria-label": o.label,
	});
