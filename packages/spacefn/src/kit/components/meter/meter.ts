import { el, type Node } from "../../core/node.ts";

export interface MeterOptions {
	readonly value: number;
	readonly min?: number;
	readonly max?: number;
	/** What's measured, shown above the bar: `Storage`. */
	readonly label?: string;
	/** The value as it reads, shown beside the label: `12 of 16 GB`. A percentage by default. */
	readonly valueText?: string;
	/** From here up the bar turns amber. */
	readonly warn?: number;
	/** From here up the bar turns red. */
	readonly danger?: number;
	readonly id?: string;
}

/**
 * A measurement within a known range that stands still, such as disk usage
 * or a plan's quota, with the ARIA of Effect UI's `Meter`. It turns amber
 * past `warn` and red past `danger`. Use `progress` for a task moving to done.
 */
export const meterNode = (o: MeterOptions): Node => {
	const min = o.min ?? 0;
	const max = o.max ?? 100;
	const value = Math.min(max, Math.max(min, o.value));
	const percent = max > min ? ((value - min) / (max - min)) * 100 : 0;
	const text = o.valueText ?? `${Math.round(percent)}%`;
	const level =
		o.danger !== undefined && value >= o.danger
			? "danger"
			: o.warn !== undefined && value >= o.warn
				? "warn"
				: "ok";
	const labelId = o.label && o.id ? `${o.id}-label` : undefined;
	return el(
		"div",
		{
			class: "ui-meter",
			id: o.id,
			role: "meter",
			"aria-valuemin": String(min),
			"aria-valuemax": String(max),
			"aria-valuenow": String(value),
			"aria-valuetext": text,
			"aria-labelledby": labelId,
			"aria-label": labelId ? undefined : o.label,
			"data-level": level,
		},
		o.label &&
			el(
				"div",
				{ class: "ui-meter-header" },
				el("span", { class: "ui-meter-label", id: labelId }, o.label),
				el("span", { class: "ui-meter-value", "aria-hidden": "true" }, text),
			),
		el(
			"div",
			{ class: "ui-meter-track" },
			el("div", {
				class: "ui-meter-indicator",
				style: `inline-size:${Math.round(percent * 1000) / 1000}%`,
			}),
		),
	);
};
