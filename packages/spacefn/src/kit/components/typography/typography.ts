import { el, type Node } from "../../core/node.ts";

/**
 * Long-form text, such as an article or rendered Markdown: headings, paragraphs,
 * lists, quotes, code and tables inside it get the Kit's type scale and spacing.
 */
export const proseNode = (): Node => el("div", { class: "ui-prose" });
