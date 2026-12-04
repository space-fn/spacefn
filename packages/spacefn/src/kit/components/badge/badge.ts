import { el, variant, type Node } from "../../core/node.ts";

export interface BadgeOptions {
	readonly variant?: "default" | "secondary" | "outline" | "destructive";
}

/** A short label, such as a status. */
export const badgeNode = (o: BadgeOptions = {}): Node =>
	el("span", { class: "ui-badge", "data-variant": variant(o.variant) });
