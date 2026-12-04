import { el, type Node } from "../../core/node.ts";

/** A key or shortcut, such as ⌘K. */
export const kbdNode = (): Node => el("kbd", { class: "ui-kbd" });
