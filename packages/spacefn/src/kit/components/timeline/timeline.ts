import { el, iconNode, slot, type Node } from "../../core/node.ts";
import type { IconName } from "../../icons/names.ts";
import { relativeTimeNode } from "../relative-time/relative-time.ts";
import type { Tone } from "../status/status.ts";

export interface TimelineItem {
	/** What happened: `Order shipped`. Text or markup. */
	readonly title: unknown;
	/** More about it: who did it, a note, a link. */
	readonly description?: unknown;
	/** When, as text shown as given: `Mar 3, 10:42`. */
	readonly time?: string;
	/** When, as a moment shown relative to now: `3 hours ago`. */
	readonly at?: Date | number | string;
	/** An icon in its marker in place of the dot. */
	readonly icon?: IconName;
	readonly tone?: Tone;
}

export interface TimelineOptions {
	readonly items: ReadonlyArray<TimelineItem>;
	/** What it's the history of, for screen readers: `Order history`. */
	readonly label?: string;
	/** What relative times are counted from, now by default. */
	readonly now?: Date | number;
}

/** Events in order, each with a marker on a line: an order's history, an activity feed. */
export const timelineNode = (o: TimelineOptions): Node =>
	el(
		"ol",
		{ class: "ui-timeline", "aria-label": o.label },
		o.items.map((item) =>
			el(
				"li",
				{ class: "ui-timeline-item", "data-tone": item.tone ?? "neutral" },
				el(
					"span",
					{
						class: "ui-timeline-marker",
						"data-icon": item.icon ? "" : undefined,
						"aria-hidden": "true",
					},
					item.icon && iconNode(item.icon),
				),
				el(
					"div",
					{ class: "ui-timeline-content" },
					el("div", { class: "ui-timeline-title" }, slot(item.title)),
					item.description !== undefined &&
						el("div", { class: "ui-timeline-description" }, slot(item.description)),
					item.at !== undefined
						? relativeTimeNode(
								o.now === undefined ? { date: item.at } : { date: item.at, now: o.now },
							)
						: item.time !== undefined && el("span", { class: "ui-timeline-time" }, item.time),
				),
			),
		),
	);
