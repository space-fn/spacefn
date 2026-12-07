import { el, type Node } from "../../core/node.ts";

/** A surface that groups related content. */
export const cardNode = (): Node => el("div", { class: "ui-card" });
export const cardHeaderNode = (): Node => el("div", { class: "ui-card-header" });
export const cardTitleNode = (): Node => el("h3", { class: "ui-card-title" });
export const cardDescriptionNode = (): Node => el("p", { class: "ui-card-description" });
/** Sits at the header's end, such as a button. */
export const cardActionNode = (): Node => el("div", { class: "ui-card-action" });
export const cardContentNode = (): Node => el("div", { class: "ui-card-content" });
export const cardFooterNode = (): Node => el("div", { class: "ui-card-footer" });
