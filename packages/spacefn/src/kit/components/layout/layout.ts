import { el, type Node } from "../../core/node.ts";

/** Room between children, in the theme's spacing steps: `4` is `1rem`. */
const gapStyle = (gap: number | undefined) => (gap === undefined ? undefined : `--ui-gap: ${gap}`);

export interface StackOptions {
	readonly gap?: number;
	/** How children line up across: stretched by default. */
	readonly align?: "start" | "center" | "end" | "stretch";
}

/** Children one under another, an even gap apart. */
export const stackNode = (o: StackOptions = {}): Node =>
	el("div", {
		class: "ui-stack",
		style: gapStyle(o.gap),
		"data-align": o.align === "stretch" ? undefined : o.align,
	});

export interface ClusterOptions {
	readonly gap?: number;
	/** How children line up across: centred by default. */
	readonly align?: "start" | "center" | "end" | "baseline";
	/** Where the row sits along: at the start by default; `between` spreads it. */
	readonly justify?: "start" | "center" | "end" | "between";
	/** Keeps children on one line instead of wrapping. */
	readonly nowrap?: boolean;
}

/** Children side by side, an even gap apart, wrapping onto new lines. */
export const clusterNode = (o: ClusterOptions = {}): Node =>
	el("div", {
		class: "ui-cluster",
		style: gapStyle(o.gap),
		"data-align": o.align === "center" ? undefined : o.align,
		"data-justify": o.justify === "start" ? undefined : o.justify,
		"data-nowrap": o.nowrap,
	});
