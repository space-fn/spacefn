import { el, iconNode, type Node } from "../../core/node.ts";
import type { IconName } from "../../icons/names.ts";
import { kitLocale } from "../../lang.ts";
import { sparklineNode, type SparklineOptions } from "./sparkline.ts";

export interface StatOptions {
	/** What's measured: `Revenue`, `Active users`. */
	readonly label: string;
	/** The figure, as it should read: `$48,210`, `1,284`. */
	readonly value: string;
	/** How much it moved, in percent: `12.5` reads `+12.5%`. */
	readonly change?: number;
	/** What the change is against: `vs last month`. */
	readonly changeLabel?: string;
	/** A fall is good news, as for churn or response time: down shows green. */
	readonly invert?: boolean;
	readonly icon?: IconName;
	/** The recent points, oldest first, drawn as a sparkline. */
	readonly trend?: ReadonlyArray<number>;
	readonly trendType?: SparklineOptions["type"];
}

const changeText = (n: number) =>
	`${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toLocaleString(kitLocale("en"), { maximumFractionDigits: 1 })}%`;

/**
 * A key figure on a dashboard: its label, value, how much it moved, green
 * for good and red for bad, and a sparkline of where it's been. Children go
 * after it, such as a link to the full report.
 */
export const statNode = (o: StatOptions): Node => {
	const direction =
		o.change === undefined || o.change === 0 ? "flat" : o.change > 0 ? "up" : "down";
	const tone =
		direction === "flat" ? "neutral" : (direction === "up") !== !!o.invert ? "good" : "bad";
	return el(
		"div",
		{ class: "ui-stat" },
		el(
			"div",
			{ class: "ui-stat-header" },
			el("span", { class: "ui-stat-label" }, o.label),
			o.icon && iconNode(o.icon),
		),
		el("div", { class: "ui-stat-value" }, o.value),
		(o.change !== undefined || o.changeLabel) &&
			el(
				"div",
				{ class: "ui-stat-footer" },
				o.change !== undefined &&
					el(
						"span",
						{ class: "ui-stat-change", "data-direction": direction, "data-tone": tone },
						iconNode(
							direction === "up"
								? "arrow-up-right"
								: direction === "down"
									? "arrow-down-right"
									: "minus",
						),
						changeText(o.change),
					),
				o.changeLabel && el("span", { class: "ui-stat-change-label" }, o.changeLabel),
			),
		o.trend &&
			o.trend.length > 1 &&
			el(
				"div",
				{ class: "ui-stat-trend", "data-tone": tone },
				sparklineNode({ values: o.trend, type: o.trendType ?? "area" }),
			),
	);
};

/** Stat cards side by side, wrapping onto new rows as the page narrows. */
export const statGroupNode = (): Node => el("div", { class: "ui-stat-group" });
