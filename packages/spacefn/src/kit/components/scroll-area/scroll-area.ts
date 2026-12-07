import { el, type Node } from "../../core/node.ts";

export interface ScrollAreaOptions {
	/** What it holds, for screen readers: it's focusable so the keyboard can scroll it. */
	readonly label?: string;
}

/** A box that scrolls, with thin scrollbars. Size it with a class or style. */
export const scrollAreaNode = (o: ScrollAreaOptions = {}): Node =>
	el("div", { class: "ui-scroll-area", tabindex: "0", role: "region", "aria-label": o.label });
