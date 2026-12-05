import { el, type Node } from "../../core/node.ts";

export interface TimePickerOptions {
	readonly name?: string;
	readonly id?: string;
	/** The time, `HH:mm`, or `HH:mm:ss` with `seconds`. */
	readonly value?: string;
	/** The earliest and latest times it takes, `HH:mm`. */
	readonly min?: string;
	readonly max?: string;
	/** Minutes between the times it steps through, 1 by default. */
	readonly stepMinutes?: number;
	/** Shows and takes seconds. */
	readonly seconds?: boolean;
	readonly required?: boolean;
	readonly invalid?: boolean;
	/** The input's accessible name, when no `<label>` points at it. */
	readonly label?: string;
}

/**
 * A time of day: the browser's own time input, so it's typed hour, minute (and
 * AM/PM, as the locale writes it) one part at a time, stepped with the arrow
 * keys, and picked from a wheel on phones. It sends `HH:mm` with a form.
 */
export const timePickerNode = (o: TimePickerOptions = {}): Node =>
	el("input", {
		class: "ui-input ui-time-picker",
		type: "time",
		name: o.name,
		id: o.id,
		value: o.value,
		min: o.min,
		max: o.max,
		step: o.seconds ? 1 : o.stepMinutes && o.stepMinutes > 1 ? o.stepMinutes * 60 : undefined,
		required: o.required,
		"aria-invalid": o.invalid ? "true" : undefined,
		"aria-label": o.label,
	});
