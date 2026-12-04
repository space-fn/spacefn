import { el, type Node } from "../../core/node.ts";

/** A placeholder while content loads. Size it with a class or style. */
export const skeletonNode = (): Node => el("div", { class: "ui-skeleton", "aria-hidden": "true" });
