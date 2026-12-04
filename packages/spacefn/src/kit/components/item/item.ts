import { el, variant, type Node } from "../../core/node.ts";

export interface ItemOptions {
	readonly variant?: "default" | "outline" | "muted";
	readonly size?: "default" | "sm";
}

/** A row of media, text and actions, such as a person in a list. */
export const itemNode = (o: ItemOptions = {}): Node =>
	el("div", { class: "ui-item", "data-variant": variant(o.variant), "data-size": variant(o.size) });
export const itemMediaNode = (): Node => el("div", { class: "ui-item-media" });
export const itemContentNode = (): Node => el("div", { class: "ui-item-content" });
export const itemTitleNode = (): Node => el("div", { class: "ui-item-title" });
export const itemDescriptionNode = (): Node => el("p", { class: "ui-item-description" });
export const itemActionsNode = (): Node => el("div", { class: "ui-item-actions" });
/** Items in a list. */
export const itemGroupNode = (): Node => el("div", { class: "ui-item-group", role: "list" });
