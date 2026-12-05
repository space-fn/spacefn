import { type Attrs, type ChildInput, el, iconNode, type Node } from "../../core/node.ts";
import { kitText, pageLocale } from "../../lang.ts";

export interface CalendarOptions {
	/** Sends the picked date, as `YYYY-MM-DD`, with a form. */
	readonly name?: string;
	/** The picked date, `YYYY-MM-DD`. */
	readonly value?: string;
	/** The month it shows, `YYYY-MM`; the picked date's, or this month's, by default. */
	readonly month?: string;
	/** The first and last dates that can be picked, `YYYY-MM-DD`. */
	readonly min?: string;
	readonly max?: string;
	/** Names the months and days, and picks the first day of the week; the browser's by default. */
	readonly locale?: string;
	readonly label?: string;
}

/** `<ui-calendar>` with its month buttons, and the host its months are drawn in. */
const calendarElement = (attrs: Attrs, ...inputs: ReadonlyArray<ChildInput>) =>
	el(
		"ui-calendar",
		{
			class: "ui-calendar",
			role: "group",
			"data-month-label": kitText("calendar.month"),
			"data-year-label": kitText("calendar.year"),
			...attrs,
		},
		el(
			"div",
			{ class: "ui-calendar-nav" },
			el(
				"button",
				{
					type: "button",
					class: "ui-calendar-step",
					"data-step": "-1",
					"aria-label": kitText("calendar.previousMonth"),
				},
				iconNode("chevron-left"),
			),
			el(
				"button",
				{
					type: "button",
					class: "ui-calendar-step",
					"data-step": "1",
					"aria-label": kitText("calendar.nextMonth"),
				},
				iconNode("chevron-right"),
			),
		),
		// The browser draws the months: a morph leaves them be.
		el("div", { class: "ui-calendar-months", "data-ignore-morph": "" }),
		...inputs,
	);

/**
 * A month of days to pick one from, for a Datastar page: `defineUi()` draws the
 * days in the browser, and a pick fires `input` and `change` on it, and on its
 * hidden input when it has a `name`. A Page uses `Ui.calendar`, on `effect/ui/kit`.
 */
export const calendarNode = (o: CalendarOptions = {}): Node =>
	calendarElement(
		{
			"aria-label": o.label,
			"data-value": o.value,
			"data-month": o.month,
			"data-min": o.min,
			"data-max": o.max,
			"data-locale": o.locale ?? pageLocale(),
		},
		o.name !== undefined && el("input", { type: "hidden", name: o.name, value: o.value ?? "" }),
	);

export interface RangeCalendarOptions {
	/** Send the first and last days, as `YYYY-MM-DD`, with a form. */
	readonly startName?: string;
	readonly endName?: string;
	/** The first and last days of the range, `YYYY-MM-DD`. */
	readonly start?: string;
	readonly end?: string;
	/** The first month it shows, `YYYY-MM`; the range's, or this month's, by default. */
	readonly month?: string;
	/** How many months it shows side by side, 1 by default. */
	readonly months?: number;
	readonly min?: string;
	readonly max?: string;
	readonly locale?: string;
	readonly label?: string;
}

/**
 * Months of days to pick a range from, for a Datastar page: the first press
 * picks one end, the range follows the pointer or the arrow keys, and the
 * second press picks the other end (Escape lets go of the first). A pick fires
 * `input` and `change` on it, or on its hidden inputs. A Page uses
 * `Ui.rangeCalendar`, on `effect/ui/kit`.
 */
export const rangeCalendarNode = (o: RangeCalendarOptions = {}): Node =>
	calendarElement(
		{
			class: "ui-calendar ui-range-calendar",
			"aria-label": o.label,
			"data-range": "",
			"data-start": o.start,
			"data-end": o.end,
			"data-month": o.month,
			"data-months": o.months && o.months > 1 ? o.months : undefined,
			"data-min": o.min,
			"data-max": o.max,
			"data-locale": o.locale ?? pageLocale(),
		},
		o.startName !== undefined &&
			el("input", { type: "hidden", name: o.startName, value: o.start ?? "", "data-end": "start" }),
		o.endName !== undefined &&
			el("input", { type: "hidden", name: o.endName, value: o.end ?? "", "data-end": "end" }),
	);

export interface DatePickerOptions {
	readonly id: string;
	readonly name?: string;
	/** The date, `YYYY-MM-DD`. */
	readonly value?: string;
	readonly label?: string;
	readonly placeholder?: string;
	readonly min?: string;
	readonly max?: string;
	readonly locale?: string;
}

/**
 * A date field with a calendar in a popover, for a Datastar page: pick the date,
 * or type it the way people write one ("24 Dec 2026", "12/24", "dec 2026") and
 * the calendar follows; `defineUi()` writes it back as `YYYY-MM-DD`. A Page uses
 * `Ui.datePicker`, on `effect/ui/kit`.
 */
export const datePickerNode = (o: DatePickerOptions): Node =>
	el(
		"div",
		{ class: "ui-date-picker" },
		el(
			"div",
			{ class: "ui-input-group", role: "group" },
			el("input", {
				class: "ui-input-group-control",
				type: "text",
				id: o.id,
				name: o.name,
				value: o.value,
				placeholder: o.placeholder ?? "YYYY-MM-DD",
				pattern: "\\d{4}-\\d{2}-\\d{2}",
				autocomplete: "off",
				"aria-label": o.label,
			}),
			el(
				"button",
				{
					type: "button",
					class: "ui-input-group-button",
					popovertarget: `${o.id}-calendar`,
					"aria-label": kitText("calendar.chooseDate"),
				},
				iconNode("calendar"),
			),
		),
		el(
			"div",
			{
				class: "ui-popover ui-date-picker-popup",
				id: `${o.id}-calendar`,
				popover: "auto",
				"aria-label": o.label,
			},
			calendarNode({
				value: o.value,
				min: o.min,
				max: o.max,
				locale: o.locale ?? pageLocale(),
				label: o.label,
			} as CalendarOptions),
		),
	);

export interface DateRangePickerOptions extends RangeCalendarOptions {
	readonly id: string;
	/** What the button says while no range is picked. */
	readonly placeholder?: string;
}

/**
 * A button that shows a range of dates and opens a calendar of two months in a
 * popover to pick it from, for a Datastar page. Its hidden inputs send the
 * range's ends with a form. A Page uses `Ui.dateRangePicker`, on `effect/ui/kit`.
 */
export const dateRangePickerNode = (o: DateRangePickerOptions): Node => {
	const { id, placeholder, ...range } = o;
	return el(
		"div",
		{ class: "ui-date-range-picker" },
		el(
			"button",
			{
				type: "button",
				class: "ui-button ui-date-range-picker-trigger",
				"data-variant": "outline",
				id,
				popovertarget: `${id}-calendar`,
			},
			iconNode("calendar"),
			// `defineUi()` writes the range as the locale does: a morph leaves it be.
			el(
				"span",
				{
					class: "ui-date-range-picker-value",
					"data-placeholder": placeholder ?? kitText("calendar.pickRange"),
					"data-empty": !(o.start && o.end),
					"data-ignore-morph": "",
				},
				o.start && o.end ? `${o.start} – ${o.end}` : (placeholder ?? kitText("calendar.pickRange")),
			),
		),
		el(
			"div",
			{
				class: "ui-popover ui-date-picker-popup",
				id: `${id}-calendar`,
				popover: "auto",
				"aria-label": o.label,
			},
			rangeCalendarNode({ months: 2, ...range }),
		),
	);
};
