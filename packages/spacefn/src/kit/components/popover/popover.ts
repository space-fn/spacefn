import { el, type Node } from "../../core/node.ts";

export interface PopoverOptions {
	readonly id: string;
	/** What it holds, for screen readers. */
	readonly label?: string;
}

/**
 * A panel by its trigger, a native `popover`: the browser closes it on Escape
 * or a click outside. Its trigger carries `openPopover(id)`.
 */
export const popoverNode = (o: PopoverOptions): Node =>
	el("div", { class: "ui-popover", id: o.id, popover: "auto", "aria-label": o.label });

/** A button's attributes that toggle popover `id`. */
export const openPopover = (id: string) => ({ popovertarget: id }) as const;

export interface TooltipOptions {
	readonly id: string;
}

/** A short hint shown while its trigger has interest: hover or focus. The trigger carries `tooltipFor(id)`. */
export const tooltipNode = (o: TooltipOptions): Node =>
	el("div", { class: "ui-tooltip", id: o.id, popover: "hint", role: "tooltip" });

/** An element's attributes that show tooltip `id` and describe the element with it. */
export const tooltipFor = (id: string) => ({ interestfor: id, "aria-describedby": id }) as const;

/** A richer card shown while a link has interest, such as a profile preview. Its link carries `hoverCardFor(id)`. */
export const hoverCardNode = (o: TooltipOptions): Node =>
	el("div", { class: "ui-hover-card", id: o.id, popover: "auto" });

/** An element's attributes that show hover card `id`. */
export const hoverCardFor = (id: string) => ({ interestfor: id }) as const;
