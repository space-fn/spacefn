import { el, type Node } from "../../core/node.ts";

export interface AspectRatioOptions {
	/** Width over height: `16 / 9` or `"16 / 9"`. Default 1. */
	readonly ratio?: number | string;
}

/** A box that keeps its width-to-height ratio; an image or video in it fills it. */
export const aspectRatioNode = (o: AspectRatioOptions = {}): Node =>
	el("div", { class: "ui-aspect-ratio", style: `--ratio: ${o.ratio ?? 1}` });
