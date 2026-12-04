import { el, type Node } from "../../core/node.ts";

export interface ResizableOptions {
	readonly direction?: "horizontal" | "vertical";
}

/**
 * Panels side by side whose first panel the user drags to resize, by CSS
 * `resize`: it needs no script. Put `resizablePanel`s in it.
 */
export const resizableNode = (o: ResizableOptions = {}): Node =>
	el("div", {
		class: "ui-resizable",
		"data-direction": o.direction === "vertical" ? "vertical" : undefined,
	});
export const resizablePanelNode = (): Node => el("div", { class: "ui-resizable-panel" });
