import { el, type Node } from "../../core/node.ts";

export type Tone = "neutral" | "success" | "warning" | "destructive" | "info";

export interface StatusOptions {
	readonly tone?: Tone;
	/** A slow ripple round the dot, for something live or in progress. */
	readonly pulse?: boolean;
}

/** A coloured dot and the status it stands for, its children: `Online`, `Failed`. */
export const statusNode = (o: StatusOptions = {}): Node =>
	el(
		"span",
		{
			class: "ui-status",
			"data-tone": o.tone ?? "neutral",
			"data-pulse": o.pulse ? "" : undefined,
		},
		el("span", { class: "ui-status-dot", "aria-hidden": "true" }),
	);
