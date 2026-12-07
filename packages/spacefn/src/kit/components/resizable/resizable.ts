import { el, iconNode, type Node } from "../../core/node.ts";
import { kitText } from "../../lang.ts";

export interface ResizableOptions {
	readonly direction?: "horizontal" | "vertical";
}

/**
 * Panels side by side, with a `resizableHandle` between each two that the user
 * drags, or moves with the arrow keys, to share the space between them.
 */
export const resizableNode = (o: ResizableOptions = {}): Node =>
	el("div", {
		class: "ui-resizable",
		"data-direction": o.direction === "vertical" ? "vertical" : undefined,
	});

export interface ResizablePanelOptions {
	/** Its share of the space, against its siblings'; 1 by default. */
	readonly size?: number;
}

export const resizablePanelNode = (o: ResizablePanelOptions = {}): Node =>
	el("div", {
		class: "ui-resizable-panel",
		style: o.size !== undefined ? `flex-grow: ${o.size}` : undefined,
	});

export interface ResizableHandleOptions {
	/** Draws a grip on the line. */
	readonly withHandle?: boolean;
}

/**
 * The line between two panels. `defineUi()` moves it on a Datastar page, and a
 * Page's browser entry does on a Page.
 */
export const resizableHandleNode = (o: ResizableHandleOptions = {}): Node =>
	el(
		"div",
		{
			class: "ui-resizable-handle",
			role: "separator",
			tabindex: "0",
			"aria-label": kitText("split.resize"),
		},
		o.withHandle && el("div", { class: "ui-resizable-grip" }, iconNode("grip-vertical")),
	);
