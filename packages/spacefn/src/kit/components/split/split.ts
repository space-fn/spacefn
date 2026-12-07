import { el, slot, type Node } from "../../core/node.ts";
import { kitText } from "../../lang.ts";
import { resizableHandleNode } from "../resizable/resizable.ts";

export interface SplitOptions {
	/** The first pane: the left, or the top when vertical. */
	readonly start: unknown;
	/** The second pane. */
	readonly end: unknown;
	/** Side by side by default; `vertical` stacks the panes. */
	readonly direction?: "horizontal" | "vertical";
	/** The first pane's share, in percent: 50 by default. */
	readonly size?: number;
	/** Names the handle for screen readers: `Resize the list`. */
	readonly label?: string;
	/** Draws a grip on the line. */
	readonly withHandle?: boolean;
}

/**
 * Two panes with a line between them that the user drags, or focuses and
 * moves with the arrow keys, Home and End. It's a resizable group of two, so
 * the same script moves it on a Page and on a Datastar page.
 */
export const splitNode = (o: SplitOptions): Node => {
	const vertical = o.direction === "vertical";
	const size = Math.min(Math.max(o.size ?? 50, 0), 100);
	const handle = resizableHandleNode(o.withHandle ? { withHandle: true } : {});
	return el(
		"div",
		{ class: "ui-resizable ui-split", "data-direction": vertical ? "vertical" : undefined },
		el("div", { class: "ui-resizable-panel", style: `flex-grow: ${size}` }, slot(o.start)),
		{
			...handle,
			attrs: {
				...handle.attrs,
				"aria-label": o.label ?? kitText("split.resize"),
				"aria-orientation": vertical ? "horizontal" : "vertical",
				"aria-valuemin": "0",
				"aria-valuemax": "100",
				"aria-valuenow": String(Math.round(size)),
			},
		},
		el("div", { class: "ui-resizable-panel", style: `flex-grow: ${100 - size}` }, slot(o.end)),
	);
};
