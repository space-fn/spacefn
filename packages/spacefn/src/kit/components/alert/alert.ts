import { el, variant, type Node } from "../../core/node.ts";

export interface AlertOptions {
	readonly variant?: "default" | "destructive";
}

/** A callout for a message the user should read. Put an icon first, then the title and description. */
export const alertNode = (o: AlertOptions = {}): Node =>
	el("div", { class: "ui-alert", role: "alert", "data-variant": variant(o.variant) });
export const alertTitleNode = (): Node => el("div", { class: "ui-alert-title" });
export const alertDescriptionNode = (): Node => el("div", { class: "ui-alert-description" });
