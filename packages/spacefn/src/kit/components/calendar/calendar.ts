import { el, iconNode, type Node } from "../../core/node.ts";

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

/**
 * A month of days to pick one from, for a Datastar page: `defineUi()` draws the
 * days in the browser, and a pick fires `input` and `change` on it, and on its
 * hidden input when it has a `name`. A Page uses `Ui.calendar`, on `effect/ui/kit`.
 */
export const calendarNode = (o: CalendarOptions = {}): Node =>
	el(
		"ui-calendar",
		{
			class: "ui-calendar",
			role: "group",
			"aria-label": o.label,
			"data-value": o.value,
			"data-month": o.month,
			"data-min": o.min,
			"data-max": o.max,
			"data-locale": o.locale,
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
					"aria-label": "Previous month",
				},
				iconNode("chevron-left"),
			),
			el(
				"button",
				{ type: "button", class: "ui-calendar-step", "data-step": "1", "aria-label": "Next month" },
				iconNode("chevron-right"),
			),
		),
		// The browser draws the days: a morph leaves them be.
		el("div", { class: "ui-calendar-month", "data-ignore-morph": "" }),
		o.name !== undefined && el("input", { type: "hidden", name: o.name, value: o.value ?? "" }),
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
					"aria-label": "Choose date",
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
				locale: o.locale,
				label: o.label,
			} as CalendarOptions),
		),
	);
