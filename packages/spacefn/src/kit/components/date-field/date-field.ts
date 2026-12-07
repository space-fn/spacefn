import { type Child, el, iconNode, type Node } from "../../core/node.ts";
import { kitLocale, kitText } from "../../lang.ts";
import {
	type Fields,
	type Part,
	parse,
	periods,
	pieces,
	PLACEHOLDER,
	range,
	type Shape,
	text,
	usesHour12,
} from "./segments.ts";

interface SegmentedOptions {
	readonly name?: string;
	readonly id?: string;
	readonly min?: string;
	readonly max?: string;
	readonly required?: boolean;
	readonly disabled?: boolean;
	readonly invalid?: boolean;
	/** The field's accessible name, when no `<label>` points at it. */
	readonly label?: string;
	/** Whose order and clock it shows, `en-US` by default. */
	readonly locale?: string;
	/** A 12-hour clock with AM and PM, or 24 hours; the locale's choice by default. */
	readonly hour12?: boolean;
}

export interface TimePickerOptions extends SegmentedOptions {
	/** The time, `HH:mm`, or `HH:mm:ss` with `seconds`. */
	readonly value?: string;
	/** Minutes between the times it steps through and lists, 1 to step and 30 to list by default. */
	readonly stepMinutes?: number;
	/** Shows and takes seconds. */
	readonly seconds?: boolean;
}

export interface DateFieldOptions extends SegmentedOptions {
	/** The day, `YYYY-MM-DD`, or `YYYY-MM-DDTHH:mm` with `time`. */
	readonly value?: string;
	/** Takes a time of day as well. */
	readonly time?: boolean;
}

const label = (part: Part) => kitText(`dateField.${part}`);

/** The hidden input that holds the value a form sends and a Page's `onInput` reads. */
export const segmentedInputNode = (o: { readonly name?: string; readonly value?: string }): Node =>
	el("input", { type: "hidden", class: "ui-date-field-value", name: o.name, value: o.value });

const segmentsNode = (o: SegmentedOptions & { readonly value?: string }, s: Shape): Node => {
	const locale = o.locale ?? kitLocale();
	const hour12 = usesHour12(locale, s);
	const labels = periods(locale);
	const fields: Fields = parse(o.value, s, hour12);
	return el(
		"div",
		{ class: "ui-date-segments" },
		...pieces(locale, { ...s, hour12: s.time ? hour12 : undefined }).map((p) => {
			if ("literal" in p)
				return el("span", { class: "ui-date-literal", "aria-hidden": "true" }, p.literal);
			const [min, max] = range(p.part, hour12);
			const n = fields[p.part];
			return el(
				"span",
				{
					class: "ui-date-segment",
					role: "spinbutton",
					tabindex: o.disabled ? undefined : "0",
					inputmode: p.part === "dayPeriod" ? undefined : "numeric",
					"data-segment": p.part,
					"data-value": n === undefined ? undefined : String(n),
					"data-empty": n === undefined ? "" : undefined,
					"data-periods": p.part === "dayPeriod" ? labels.join("|") : undefined,
					"data-placeholder": p.part === "dayPeriod" ? labels[0] : PLACEHOLDER[p.part],
					"aria-label": label(p.part),
					"aria-valuemin": String(min),
					"aria-valuemax": String(max),
					"aria-valuenow": n === undefined ? undefined : String(n),
					"aria-valuetext": n === undefined ? kitText("dateField.empty") : text(p.part, n, labels),
					"data-empty-text": kitText("dateField.empty"),
					"aria-disabled": o.disabled ? "true" : undefined,
				},
				n === undefined
					? p.part === "dayPeriod"
						? labels[0]
						: PLACEHOLDER[p.part]
					: text(p.part, n, labels),
			);
		}),
	);
};

const groupAttrs = (o: SegmentedOptions, s: Shape, extra = "", step?: number) => ({
	class: `ui-input-group ui-date-field${extra}`,
	role: "group",
	id: o.id,
	"aria-label": o.label,
	"aria-invalid": o.invalid ? "true" : undefined,
	"aria-required": o.required ? "true" : undefined,
	"aria-disabled": o.disabled ? "true" : undefined,
	"data-date": s.date ? "" : undefined,
	"data-time": s.time ? "" : undefined,
	"data-seconds": s.seconds ? "" : undefined,
	"data-step": step && step > 1 ? String(step) : undefined,
	"data-min": o.min,
	"data-max": o.max,
});

const pad = (n: number) => String(n).padStart(2, "0");
const minutesOf = (time: string | undefined, fallback: number) => {
	const m = time ? /^(\d{2}):(\d{2})/.exec(time) : null;
	return m ? +m[1]! * 60 + +m[2]! : fallback;
};

/** The times a time picker lists, every `step` minutes from `min` to `max`. */
export const timeOptions = (o: TimePickerOptions): ReadonlyArray<string> => {
	const step = o.stepMinutes && o.stepMinutes >= 5 ? o.stepMinutes : 30;
	const out: string[] = [];
	for (let m = minutesOf(o.min, 0); m <= minutesOf(o.max, 24 * 60 - 1); m += step)
		out.push(`${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
	return out;
};

const timeLabel = (time: string, locale: string, hour12: boolean | undefined) =>
	new Intl.DateTimeFormat(locale, {
		hour: "numeric",
		minute: "2-digit",
		timeZone: "UTC",
		...(hour12 === undefined ? {} : { hour12 }),
	}).format(Date.UTC(2026, 0, 1, +time.slice(0, 2), +time.slice(3, 5)));

/**
 * A time of day typed in place, hour, minute (and AM/PM, as the locale's
 * clock has it) each in its own box: type the digits, or step with the arrow
 * keys. Its clock button lists times to pick from, every `stepMinutes`. It
 * sends `HH:mm` with a form; the Kit's script, on a Page or from
 * `defineUi()`, does the typing.
 */
export const timePickerNode = (
	o: TimePickerOptions = {},
	input: Child = segmentedInputNode(o),
): Node => {
	const s: Shape = { date: false, time: true, seconds: !!o.seconds, hour12: o.hour12 };
	const listId = `${o.id ?? o.name ?? "time"}-times`;
	const selected = o.value?.slice(0, 5);
	return el(
		"div",
		groupAttrs(o, s, " ui-time-picker", o.seconds ? undefined : o.stepMinutes),
		input,
		segmentsNode(o, s),
		el(
			"button",
			{
				type: "button",
				class: "ui-input-group-button",
				popovertarget: listId,
				disabled: o.disabled,
				"aria-label": kitText("dateField.chooseTime"),
			},
			iconNode("clock"),
		),
		el(
			"div",
			{
				class: "ui-popover ui-time-list",
				id: listId,
				popover: "auto",
				role: "listbox",
				"aria-label": o.label ?? kitText("dateField.times"),
			},
			...timeOptions(o).map((time) =>
				el(
					"button",
					{
						type: "button",
						class: "ui-time-option",
						role: "option",
						"data-value": time,
						"aria-selected": time === selected ? "true" : "false",
					},
					timeLabel(time, o.locale ?? kitLocale(), o.hour12),
				),
			),
		),
	);
};

/**
 * A day typed in place, day, month and year each in its own box in the
 * locale's order, for a date someone knows by heart such as a birthday; with
 * `time`, a time of day after it. Use `Ui.datePicker` to pick from a calendar.
 */
export const dateFieldNode = (
	o: DateFieldOptions = {},
	input: Child = segmentedInputNode(o),
): Node => {
	const s: Shape = { date: true, time: !!o.time, seconds: false, hour12: o.hour12 };
	return el("div", groupAttrs(o, s), input, segmentsNode(o, s));
};
