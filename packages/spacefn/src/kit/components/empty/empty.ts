import { el, type Node } from "../../core/node.ts";

/** What a list or page shows when it has nothing yet. */
export const emptyNode = (): Node => el("div", { class: "ui-empty" });
/** An icon or picture above the title. */
export const emptyMediaNode = (): Node => el("div", { class: "ui-empty-media" });
export const emptyTitleNode = (): Node => el("h3", { class: "ui-empty-title" });
export const emptyDescriptionNode = (): Node => el("p", { class: "ui-empty-description" });
/** Actions, such as the button that adds the first item. */
export const emptyContentNode = (): Node => el("div", { class: "ui-empty-content" });
