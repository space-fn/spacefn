/**
 * The Kit's components that need keyboard work the platform lacks, drawn on
 * `effect/ui/kit`: a menu, a combobox, tabs, calendars and date pickers.
 * Each is controlled: the Page keeps `open`, `value` or `month` in its Model
 * and gets a message back when the user asks to change it.
 */
import { DateTime } from "effect";
import type { View } from "effect/ui";
import {
	AlertDialog,
	Calendar,
	Combobox,
	ContextMenu,
	DatePicker,
	Menu,
	Popover,
	RangeCalendar,
	Tabs,
} from "effect/ui/kit";

import { avatarNode, type AvatarOptions } from "./components/avatar/avatar.ts";
import { buttonNode } from "./components/button/button.ts";
import { caption, clampMonth, type YearMonth } from "./components/calendar/dates.ts";
import { selectNode } from "./components/select/select.ts";
import { tabCountNode } from "./components/tabs/tabs.ts";
import { apply, type H } from "./core/effect.ts";
import { iconNode } from "./core/node.ts";
import type { IconName } from "./icons/names.ts";
import { kitText, pageLocale } from "./lang.ts";

const icon = <M>(h: H<M>, name: IconName) => apply(h, h.svg, iconNode(name));

/** One item of `Ui.menu`. */
export interface MenuEntry {
	readonly value: string;
	readonly label: string;
	readonly icon?: IconName | undefined;
	readonly shortcut?: string | undefined;
	readonly disabled?: boolean | undefined;
	readonly destructive?: boolean | undefined;
	/** Draws a separator above the item. */
	readonly separated?: boolean | undefined;
}

export interface MenuOptions<M> {
	/** Tells two menus under one parent apart. */
	readonly key?: string | undefined;
	readonly open: boolean;
	readonly items: ReadonlyArray<MenuEntry>;
	/** The trigger's text, an icon for an icon-only trigger, or an avatar, such as the user's. */
	readonly trigger:
		| string
		| { readonly icon: IconName; readonly label: string }
		| { readonly avatar: AvatarOptions; readonly label: string };
	readonly variant?: "default" | "outline" | "secondary" | "ghost" | undefined;
	/** At the menu's top, above its items: such as who is signed in. */
	readonly header?: View.Input<M> | undefined;
	readonly onOpenChange: (open: boolean) => M;
	readonly onPick: (value: string) => M;
}

/** The parts of a `Menu` or `ContextMenu` that draw its items. */
type MenuParts = Pick<Parameters<Parameters<typeof Menu>[1]["view"]>[0], "item" | "separator">;

/** `Ui.menu`'s and `Ui.contextMenu`'s items. */
const menuItems = <M>(h: H<M>, parts: MenuParts, items: ReadonlyArray<MenuEntry>) =>
	items.flatMap((item) => [
		...(item.separated ? [parts.separator(h.div.class("ui-menu-separator"))] : []),
		parts
			.item({
				element: h.div
					.class("ui-menu-item")
					.attrs({ "data-variant": item.destructive ? "destructive" : undefined })
					.key(item.value),
				value: item.value,
			})
			.children(
				...(item.icon ? [icon(h, item.icon)] : []),
				item.label,
				...(item.shortcut ? [h.span.class("ui-menu-shortcut").children(item.shortcut)] : []),
			),
	]);

/** A button that opens a menu of actions, with arrow keys, typeahead and Escape. */
export const menu = <M>(h: H<M>, o: MenuOptions<M>) =>
	Menu(h, {
		key: o.key,
		props: {
			open: o.open,
			items: o.items.map(({ value, label, disabled }) => ({ value, label, disabled })),
		},
		onEmit: {
			RequestedOpen: () => o.onOpenChange(true),
			RequestedClose: () => o.onOpenChange(false),
			Picked: ({ value }) => o.onPick(value),
			Highlighted: () => undefined,
			RequestedQuery: () => undefined,
			Settled: () => undefined,
		},
		view: (parts) => {
			const iconOnly = typeof o.trigger !== "string";
			const avatar =
				typeof o.trigger === "string" || !("avatar" in o.trigger) ? undefined : o.trigger.avatar;
			const trigger = apply(
				h,
				h.button,
				buttonNode({
					variant: o.variant ?? (avatar ? "ghost" : "outline"),
					...(iconOnly ? { size: "icon" as const } : {}),
				}),
			);
			return h.div.class("ui-menu-anchor").children(
				parts
					.trigger({
						element: iconOnly
							? trigger.attr("aria-label", (o.trigger as { label: string }).label)
							: trigger,
					})
					.children(
						typeof o.trigger === "string"
							? o.trigger
							: "icon" in o.trigger
								? icon(h, o.trigger.icon)
								: apply(h, h.span, avatarNode(o.trigger.avatar)),
						...(iconOnly ? [] : [icon(h, "chevron-down")]),
					),
				parts
					.positioner(h.div.class("ui-positioner"))
					.children(
						parts
							.popup(h.div.class("ui-menu"))
							.children(
								...(o.header == null
									? []
									: [
											h.div.class("ui-menu-label").attrs({ role: "none" }).children(o.header),
											h.div.class("ui-menu-separator").attrs({ role: "none" }),
										]),
								...menuItems(h, parts, o.items),
							),
					),
			);
		},
	});

export interface ContextMenuOptions<M> {
	/** Tells two menus under one parent apart. */
	readonly key?: string | undefined;
	readonly open: boolean;
	readonly items: ReadonlyArray<MenuEntry>;
	/** What a right-click, a long press or the Menu key over it opens the menu from. */
	readonly area: View.Input<M>;
	readonly onOpenChange: (open: boolean) => M;
	readonly onPick: (value: string) => M;
}

/** A menu at the pointer on a right-click or a long press over `area`, with `Ui.menu`'s keys. */
export const contextMenu = <M>(h: H<M>, o: ContextMenuOptions<M>) =>
	ContextMenu(h, {
		key: o.key,
		props: {
			open: o.open,
			items: o.items.map(({ value, label, disabled }) => ({ value, label, disabled })),
		},
		onEmit: {
			RequestedOpen: () => o.onOpenChange(true),
			RequestedClose: () => o.onOpenChange(false),
			Picked: ({ value }) => o.onPick(value),
			Highlighted: () => undefined,
			Settled: () => undefined,
		},
		view: (parts) =>
			h.div.children(
				parts.trigger(h.div).children(o.area),
				parts
					.positioner(h.div.class("ui-positioner"))
					.children(parts.popup(h.div.class("ui-menu")).children(menuItems(h, parts, o.items))),
			),
	});

/** One option of `Ui.combobox`. */
export interface ComboboxEntry {
	readonly value: string;
	readonly label: string;
	readonly disabled?: boolean | undefined;
	readonly group?: string | undefined;
}

export interface ComboboxOptions<M> {
	readonly key?: string | undefined;
	readonly open: boolean;
	readonly value: string | null;
	/** The text in the input. */
	readonly inputValue: string;
	readonly items: ReadonlyArray<ComboboxEntry>;
	/** The form field the value posts as. */
	readonly name?: string | undefined;
	readonly placeholder?: string | undefined;
	/** The input's accessible name, when no `<label>` points at it. */
	readonly label?: string | undefined;
	readonly empty?: string | undefined;
	readonly onOpenChange: (open: boolean) => M;
	readonly onPick: (value: string | null) => M;
	readonly onInput: (text: string) => M;
}

/** A text input that filters a list of options, picked with the arrow keys and Enter. */
export const combobox = <M>(h: H<M>, o: ComboboxOptions<M>) =>
	Combobox(h, {
		key: o.key,
		props: {
			open: o.open,
			value: o.value,
			inputValue: o.inputValue,
			items: o.items.map(({ value, label, disabled, group }) => ({
				value,
				label,
				disabled,
				group,
			})),
			name: o.name,
		},
		onEmit: {
			RequestedOpen: () => o.onOpenChange(true),
			RequestedClose: () => o.onOpenChange(false),
			Picked: ({ value }) => o.onPick(typeof value === "string" ? value : null),
			RequestedInputValue: ({ inputValue }) => o.onInput(inputValue),
			Highlighted: () => undefined,
			Settled: () => undefined,
		},
		view: (parts) =>
			h.div.class("ui-combobox").children(
				parts.inputGroup(h.div.class("ui-input-group")).children(
					parts.input(
						h.input.class("ui-input-group-control").attrs({
							placeholder: o.placeholder,
							"aria-label": o.label,
						}),
					),
					parts
						.trigger(
							h.button
								.class("ui-input-group-button")
								.attr("aria-label", kitText("combobox.showOptions")),
						)
						.children(icon(h, "chevrons-up-down")),
				),
				parts
					.positioner(h.div.class("ui-positioner"))
					.children(
						parts
							.popup(h.div.class("ui-menu ui-combobox-popup"))
							.children(
								parts
									.empty(h.div.class("ui-combobox-empty"))
									.children(o.empty ?? kitText("results.none")),
								parts
									.list(h.div.class("ui-combobox-list"))
									.children(
										parts.items.map(({ label, value }) =>
											parts
												.item({ element: h.div.class("ui-menu-item").key(value), value })
												.children(
													label,
													parts
														.itemIndicator({ element: h.span.class("ui-menu-check"), value })
														?.children(icon(h, "check")),
												),
										),
									),
							),
					),
			),
	});

/** One tab of `Ui.tabs`. */
export interface TabEntry<M> {
	readonly value: string;
	readonly label: string;
	readonly panel: View.Input<M>;
	readonly disabled?: boolean | undefined;
	/** A count after the label, such as `12` open orders. */
	readonly count?: number | string | undefined;
}

export interface TabsOptions<M> {
	readonly key?: string | undefined;
	readonly value: string | null;
	readonly tabs: ReadonlyArray<TabEntry<M>>;
	readonly label?: string | undefined;
	readonly onSelect: (value: string) => M;
}

/** Tabs that switch panels in place, moved through with the arrow keys. */
export const tabs = <M>(h: H<M>, o: TabsOptions<M>) =>
	Tabs(h, {
		key: o.key,
		props: { value: o.value, tabs: o.tabs.map(({ value, disabled }) => ({ value, disabled })) },
		onEmit: { Selected: ({ value }) => o.onSelect(value) },
		view: (parts) =>
			parts.root(h.div.class("ui-tabs")).children(
				parts.list(h.div.class("ui-tabs-list").attrs({ "aria-label": o.label })).children(
					o.tabs.map((tab) =>
						parts
							.tab({
								element: h.button.class("ui-tabs-trigger").key(tab.value),
								value: tab.value,
							})
							.children(
								tab.label,
								...(tab.count === undefined ? [] : [apply(h, h.span, tabCountNode(tab.count))]),
							),
					),
				),
				o.tabs.map((tab) =>
					parts
						.panel({ element: h.div.class("ui-tabs-panel").key(tab.value), value: tab.value })
						?.children(tab.panel),
				),
			),
	});

const dayOf = (date: DateTime.Utc) => String(DateTime.getPartUtc(date, "day"));

interface MonthParts {
	readonly month: DateTime.Utc;
	readonly title: string;
	readonly weeks: ReadonlyArray<ReadonlyArray<DateTime.Utc>>;
	readonly heading: (element: unknown) => unknown;
	readonly grid: (element: unknown) => unknown;
	readonly cell: (options: { readonly element: unknown; readonly date: DateTime.Utc }) => unknown;
	readonly day: (options: { readonly element: unknown; readonly date: DateTime.Utc }) => unknown;
}

type Chain = { readonly children: (...inputs: ReadonlyArray<unknown>) => unknown };

const yearMonthOf = (date: DateTime.Utc | undefined): YearMonth | undefined =>
	date && {
		year: DateTime.getPartUtc(date, "year"),
		month: DateTime.getPartUtc(date, "month"),
	};

/** What a calendar's heading needs to offer its month and year lists. */
interface CaptionOptions<M> {
	readonly today: DateTime.Utc;
	readonly locale?: string | undefined;
	readonly min?: DateTime.Utc | undefined;
	readonly max?: DateTime.Utc | undefined;
	readonly onMonth: (month: DateTime.Utc) => M;
}

/**
 * The first month's heading: lists to pick its month and year from, with its
 * title for screen readers. Moving to a month asks the Page, as the arrows do.
 */
const captionView = <M>(
	h: H<M>,
	month: MonthParts,
	index: number,
	o: CaptionOptions<M>,
): ReadonlyArray<View.Input<M>> => {
	const shown = yearMonthOf(month.month)!;
	const min = yearMonthOf(o.min);
	const max = yearMonthOf(o.max);
	const lists = caption(
		shown,
		DateTime.getPartUtc(o.today, "year"),
		o.locale ?? pageLocale(),
		min,
		max,
	);
	const show = (to: YearMonth) => {
		const first = clampMonth(to, min, max);
		// A later month's lists move the first month as far.
		return o.onMonth(DateTime.makeUnsafe(Date.UTC(first.year, first.month - 1 - index, 1)));
	};
	const list = (part: string, label: string, node: Parameters<typeof selectNode>[0]) =>
		apply(h, h.select, selectNode(node))
			.class("ui-calendar-select")
			.attrs({ "aria-label": label, "data-part": part }) as unknown as {
			on: (event: "change", f: (target: { value: string }) => M) => View.Input<M>;
		};
	return [
		h.span.class("ui-sr-only").children(month.title),
		list("month", "Month", {
			options: lists.months.map((m) => ({
				value: String(m.value),
				label: m.label,
				disabled: m.disabled,
			})),
			value: String(shown.month),
			searchable: false,
		}).on("change", ({ value }) => show({ year: shown.year, month: Number(value) })),
		list("year", "Year", {
			options: lists.years.map((year) => ({ value: String(year), label: String(year) })),
			value: String(shown.year),
		}).on("change", ({ value }) => show({ year: Number(value), month: shown.month })),
	];
};

/** One month's heading and grid, shared by the calendar and the date picker. */
const monthGrid = <M>(
	h: H<M>,
	month: MonthParts,
	index: number,
	weekdays: ReadonlyArray<{ readonly short: string; readonly long: string }>,
	o: CaptionOptions<M>,
): View.Content<M> =>
	h.div
		.class("ui-calendar-month")
		.children(
			(month.heading(h.div.class("ui-calendar-title")) as Chain).children(
				...captionView(h, month, index, o),
			) as View.Input<M>,
			(month.grid(h.table.class("ui-calendar-grid")) as Chain).children(
				h.thead(
					h.tr(
						weekdays.map((day) =>
							h.th
								.class("ui-calendar-weekday")
								.attrs({ scope: "col", abbr: day.long })
								.children(day.short),
						),
					),
				),
				h.tbody(
					month.weeks.map((week) =>
						h.tr(
							week.map(
								(date) =>
									(month.cell({ element: h.td.class("ui-calendar-cell"), date }) as Chain).children(
										(
											month.day({ element: h.button.class("ui-calendar-day"), date }) as Chain
										).children(dayOf(date)),
									) as View.Content<M>,
							),
						),
					),
				),
			) as View.Input<M>,
		);

/** A range of days, both ends midnight UTC and in order. */
export interface DateRange {
	readonly start: DateTime.Utc;
	readonly end: DateTime.Utc;
}

/** The previous and next month buttons over a calendar's months. */
const calendarNav = <M>(
	h: H<M>,
	parts: { readonly previous: (b: unknown) => unknown; readonly next: (b: unknown) => unknown },
) =>
	h.div
		.class("ui-calendar-nav")
		.children(
			(
				parts.previous(
					h.button.class("ui-calendar-step").attr("aria-label", kitText("calendar.previousMonth")),
				) as Chain
			).children(icon(h, "chevron-left")) as View.Input<M>,
			(
				parts.next(
					h.button.class("ui-calendar-step").attr("aria-label", kitText("calendar.nextMonth")),
				) as Chain
			).children(icon(h, "chevron-right")) as View.Input<M>,
		);

export interface CalendarOptions<M> {
	readonly key?: string | undefined;
	readonly value: DateTime.Utc | null;
	/** The first day of the month on show. */
	readonly month: DateTime.Utc;
	readonly months?: number | undefined;
	/** The current day, from the Page's clock, so `init` stays pure. */
	readonly today: DateTime.Utc;
	readonly locale?: string | undefined;
	readonly min?: DateTime.Utc | undefined;
	readonly max?: DateTime.Utc | undefined;
	readonly onPick: (date: DateTime.Utc) => M;
	readonly onMonth: (month: DateTime.Utc) => M;
}

/** A month grid to pick a day from, moved through with the arrow keys and Page Up and Down. */
export const calendar = <M>(h: H<M>, o: CalendarOptions<M>) =>
	Calendar(h, {
		key: o.key,
		props: {
			value: o.value,
			month: o.month,
			months: o.months,
			today: o.today,
			locale: o.locale ?? pageLocale(),
			min: o.min,
			max: o.max,
		},
		onEmit: {
			Picked: ({ date }) => o.onPick(date),
			RequestedMonth: ({ month }) => o.onMonth(month),
		},
		view: (parts) =>
			parts.root(h.div.class("ui-calendar")).children(
				calendarNav(h, parts as never),
				parts.months.map((month, index) =>
					monthGrid(h, month as unknown as MonthParts, index, parts.weekdays, o),
				),
			),
	});

export interface DatePickerOptions<M> {
	readonly key?: string | undefined;
	readonly value: DateTime.Utc | null;
	readonly open: boolean;
	readonly month: DateTime.Utc;
	readonly label: string;
	/** The calendar button's name for screen readers. Default: the Kit's "Choose date", translated. */
	readonly trigger?: string | undefined;
	readonly name?: string | undefined;
	readonly today: DateTime.Utc;
	readonly locale?: string | undefined;
	readonly onPick: (date: DateTime.Utc | null) => M;
	readonly onOpenChange: (open: boolean) => M;
	readonly onMonth: (month: DateTime.Utc) => M;
}

/** A date input with a calendar in a popover. */
export const datePicker = <M>(h: H<M>, o: DatePickerOptions<M>) =>
	DatePicker(h, {
		key: o.key,
		props: {
			value: o.value,
			open: o.open,
			month: o.month,
			today: o.today,
			locale: o.locale ?? pageLocale(),
			name: o.name,
		},
		onEmit: {
			Picked: ({ date }) => o.onPick(date),
			RequestedOpen: () => o.onOpenChange(true),
			RequestedClose: () => o.onOpenChange(false),
			RequestedMonth: ({ month }) => o.onMonth(month),
		},
		view: (parts) =>
			h.div.class("ui-date-picker").children(
				h.div
					.class("ui-input-group")
					.children(
						parts.input(h.input.class("ui-input-group-control").attr("aria-label", o.label)),
						parts
							.trigger(
								h.button
									.class("ui-input-group-button")
									.attr("aria-label", o.trigger ?? kitText("calendar.chooseDate")),
							)
							.children(icon(h, "calendar")),
					),
				parts.positioner(h.div.class("ui-positioner")).children(
					parts
						.popup(h.div.class("ui-popover ui-date-picker-popup").attr("aria-label", o.label))
						.children(
							parts.root(h.div.class("ui-calendar")).children(
								calendarNav(h, parts as never),
								parts.months.map((month, index) =>
									monthGrid(h, month as unknown as MonthParts, index, parts.weekdays, o),
								),
							),
						),
				),
			),
	});

export interface RangeCalendarOptions<M> {
	readonly key?: string | undefined;
	readonly value: DateRange | null;
	/** The first day of the first month on show. */
	readonly month: DateTime.Utc;
	/** How many months it shows side by side, 1 by default. */
	readonly months?: number | undefined;
	/** The current day, from the Page's clock, so `init` stays pure. */
	readonly today: DateTime.Utc;
	readonly locale?: string | undefined;
	readonly min?: DateTime.Utc | undefined;
	readonly max?: DateTime.Utc | undefined;
	readonly onPick: (range: DateRange) => M;
	readonly onMonth: (month: DateTime.Utc) => M;
}

/**
 * Months to pick a range of days from: the first press picks one end, the
 * range follows the pointer or the arrow keys, and the second press picks the
 * other end. Escape lets go of the first.
 */
export const rangeCalendar = <M>(h: H<M>, o: RangeCalendarOptions<M>) =>
	RangeCalendar(h, {
		key: o.key,
		props: {
			value: o.value,
			month: o.month,
			months: o.months,
			today: o.today,
			locale: o.locale ?? pageLocale(),
			min: o.min,
			max: o.max,
		},
		onEmit: {
			Picked: ({ start, end }) => o.onPick({ start, end }),
			RequestedMonth: ({ month }) => o.onMonth(month),
		},
		view: (parts) =>
			parts.root(h.div.class("ui-calendar ui-range-calendar")).children(
				calendarNav(h, parts as never),
				parts.months.map((month, index) =>
					monthGrid(h, month as unknown as MonthParts, index, parts.weekdays, o),
				),
			),
	});

/** A range as the locale writes it: "Dec 1 – 7, 2026". */
const rangeText = (range: DateRange, locale: string | undefined) =>
	new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).formatRange(
		DateTime.toEpochMillis(range.start),
		DateTime.toEpochMillis(range.end),
	);

export interface DateRangePickerOptions<M> extends RangeCalendarOptions<M> {
	readonly open: boolean;
	/** The popover's accessible name. */
	readonly label: string;
	/** What the button says while no range is picked. */
	readonly placeholder?: string | undefined;
	/** Send the range's first and last days, as `YYYY-MM-DD`, with a form. */
	readonly startName?: string | undefined;
	readonly endName?: string | undefined;
	readonly onOpenChange: (open: boolean) => M;
}

/**
 * A button that shows a range of days and opens a calendar of two months in a
 * popover to pick it from. The Page keeps the range, the month and `open` in
 * its Model, and closes the popover as it takes a pick.
 */
export const dateRangePicker = <M>(h: H<M>, o: DateRangePickerOptions<M>) => {
	const hidden = (name: string | undefined, date: DateTime.Utc | undefined) =>
		name === undefined
			? []
			: [
					h.input.attrs({
						type: "hidden",
						name,
						value: date ? DateTime.formatIsoDateUtc(date) : "",
					}),
				];
	return Popover(h, {
		key: o.key,
		props: { open: o.open, align: "start" },
		onEmit: {
			RequestedOpen: () => o.onOpenChange(true),
			RequestedClose: () => o.onOpenChange(false),
			Settled: () => undefined,
		},
		view: (parts) =>
			h.div.class("ui-date-range-picker").children(
				parts
					.trigger({
						element: h.button
							.class("ui-button ui-date-range-picker-trigger")
							.attr("data-variant", "outline"),
					})
					.children(
						icon(h, "calendar"),
						h.span
							.class("ui-date-range-picker-value")
							.attrs({ "data-empty": o.value ? undefined : "" })
							.children(
								o.value
									? rangeText(o.value, o.locale ?? pageLocale())
									: (o.placeholder ?? kitText("calendar.pickRange")),
							),
					),
				parts.portal(h.div)?.children(
					parts.positioner(h.div.class("ui-positioner")).children(
						parts
							.popup(h.div.class("ui-popover ui-date-picker-popup").attr("aria-label", o.label))
							.children(
								rangeCalendar(h, {
									...o,
									months: o.months ?? 2,
									onPick: (range) => o.onPick(range),
								}),
							),
					),
				),
				...hidden(o.startName, o.value?.start),
				...hidden(o.endName, o.value?.end),
			),
	});
};

export interface ConfirmDialogOptions<M> {
	/** Tells two dialogs under one parent apart. */
	readonly key?: string | undefined;
	/** Whether it shows: the Page keeps it in its Model and sets it from any message. */
	readonly open: boolean;
	readonly title: string;
	readonly description?: string | undefined;
	/** The confirming button's text. */
	readonly confirm: string;
	/** The other button's text. Default "Cancel". */
	readonly cancel?: string | undefined;
	/** Draws the confirming button red, for what can't be undone. */
	readonly destructive?: boolean | undefined;
	readonly size?: "default" | "sm" | undefined;
	/** More content between the description and the buttons. */
	readonly body?: View.Input<M>;
	/** Cancel and Escape send `onOpenChange(false)`. */
	readonly onOpenChange: (open: boolean) => M;
	readonly onConfirm: M;
}

/**
 * `Ui.alertDialog` that the Page opens from its Model rather than a button's
 * attributes, so a message (a row menu's item, an update) can ask for a
 * confirmation. Focus starts on Cancel; neither Escape nor a click outside
 * confirms.
 */
export const confirmDialog = <M>(h: H<M>, o: ConfirmDialogOptions<M>) =>
	AlertDialog(h, {
		key: o.key,
		props: { open: o.open },
		onEmit: {
			RequestedOpen: () => o.onOpenChange(true),
			RequestedClose: () => o.onOpenChange(false),
			Settled: () => undefined,
		},
		view: (parts) =>
			h.div.class("ui-confirm-dialog").children(
				parts.portal(h.div)?.children(
					parts.backdrop(h.div.class("ui-dialog-backdrop")),
					parts
						.popup(
							h.div.class("ui-dialog").attrs({ "data-size": o.size === "sm" ? "sm" : undefined }),
						)
						.children(
							h.div
								.class("ui-dialog-header")
								.children(
									parts.title(h.h2.class("ui-dialog-title")).children(o.title),
									o.description === undefined
										? null
										: parts.description(h.p.class("ui-dialog-description")).children(o.description),
								),
							o.body ?? null,
							h.div.class("ui-dialog-footer").children(
								parts
									.initialFocus(parts.close(apply(h, h.button, buttonNode({ variant: "outline" }))))
									.children(o.cancel ?? kitText("dialog.cancel")),
								apply(
									h,
									h.button,
									buttonNode({ variant: o.destructive ? "destructive" : "default" }),
								)
									.attrs({ type: "button" })
									.on("click", o.onConfirm)
									.children(o.confirm),
							),
						),
				),
			),
	});
