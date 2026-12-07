import { inlineKey } from "../../core/keys.client.ts";
import { caption, clampMonth, parseTyped, type YearMonth } from "./dates.ts";

/** Dates are days at midnight UTC, so no time zone moves one across a day. */
const DAY = 86_400_000;

const parse = (text: string | null | undefined): number | undefined => {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text ?? "");
	if (!match) return undefined;
	const date = Date.UTC(+match[1]!, +match[2]! - 1, +match[3]!);
	return new Date(date).getUTCDate() === +match[3]! ? date : undefined;
};

const iso = (date: number) => new Date(date).toISOString().slice(0, 10);

const today = () => {
	const now = new Date();
	return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
};

const addMonths = (date: number, months: number) => {
	const d = new Date(date);
	const target = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1);
	const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months + 1, 0)).getUTCDate();
	return target + (Math.min(d.getUTCDate(), last) - 1) * DAY;
};

const yearMonth = (date: number | undefined): YearMonth | undefined => {
	if (date === undefined) return undefined;
	const d = new Date(date);
	return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
};

const monthStart = (date: number) => {
	const d = new Date(date);
	return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
};

/** The weekday a week starts on, 0 for Sunday, as the locale has it. */
const weekStart = (locale: string) => {
	const info = new Intl.Locale(locale) as Intl.Locale & {
		getWeekInfo?: () => { firstDay: number };
		weekInfo?: { firstDay: number };
	};
	return ((info.getWeekInfo?.() ?? info.weekInfo)?.firstDay ?? 7) % 7;
};

/** A range calendar's ends, in order, or undefined. */
const ordered = (a: number | undefined, b: number | undefined) =>
	a === undefined || b === undefined ? undefined : a <= b ? ([a, b] as const) : ([b, a] as const);

/** Writes a date range picker's range on its button, as the locale writes one. */
const showRange = (calendar: HTMLElement) => {
	const label = calendar
		.closest(".ui-date-range-picker")
		?.querySelector<HTMLElement>(".ui-date-range-picker-value");
	if (!label) return;
	const range = ordered(parse(calendar.dataset.start), parse(calendar.dataset.end));
	const format = new Intl.DateTimeFormat(calendar.dataset.locale || navigator.language, {
		dateStyle: "medium",
		timeZone: "UTC",
	});
	label.textContent = range ? format.formatRange(...range) : (label.dataset.placeholder ?? "");
	label.toggleAttribute("data-empty", !range);
};

/**
 * `<ui-calendar>`: draws `calendarNode`'s or `rangeCalendarNode`'s months in the
 * browser, and keeps them in step with its `data-*` attributes, so a morph that
 * changes them redraws them.
 */
const defineElement = () =>
	class UiCalendar extends HTMLElement {
		static observedAttributes = [
			"data-value",
			"data-start",
			"data-end",
			"data-month",
			"data-months",
			"data-min",
			"data-max",
			"data-locale",
		];
		/** The day the arrow keys move from. */
		#focus: number | undefined;
		/** A range's first press, until its second. */
		#anchor: number | undefined;
		/** The day the range in progress reaches to: hovered, or moved to with the keys. */
		#target: number | undefined;
		/** Where the pointer last was, so a day drawn under a still pointer isn't taken as hovered. */
		#pointer = "";

		connectedCallback() {
			this.addEventListener("click", this.#onClick);
			this.addEventListener("keydown", this.#onKey);
			this.addEventListener("pointerover", this.#onHover);
			this.addEventListener("input", this.#onCaption);
			this.addEventListener("change", this.#onCaption);
			this.#draw();
		}

		disconnectedCallback() {
			this.removeEventListener("click", this.#onClick);
			this.removeEventListener("keydown", this.#onKey);
			this.removeEventListener("pointerover", this.#onHover);
			this.removeEventListener("input", this.#onCaption);
			this.removeEventListener("change", this.#onCaption);
		}

		attributeChangedCallback() {
			if (this.isConnected) this.#draw();
		}

		/** Lets go of a range's first press, as a date range picker does when it closes. */
		release() {
			if (this.#anchor === undefined) return;
			this.#anchor = this.#target = undefined;
			this.#mark();
		}

		get #range() {
			return this.hasAttribute("data-range");
		}

		get #value() {
			return this.#range ? parse(this.dataset.start) : parse(this.dataset.value);
		}

		get #count() {
			return Math.max(1, Math.min(12, Number(this.dataset.months) || 1));
		}

		get #month() {
			const shown = /^\d{4}-\d{2}$/.test(this.dataset.month ?? "")
				? parse(`${this.dataset.month}-01`)
				: undefined;
			return monthStart(shown ?? this.#value ?? today());
		}

		#allowed(date: number) {
			const min = parse(this.dataset.min);
			const max = parse(this.dataset.max);
			return (min === undefined || date >= min) && (max === undefined || date <= max);
		}

		#show(date: number) {
			this.dataset.month = iso(date).slice(0, 7);
		}

		/** Whether a day is in one of the months on show. */
		#shows(date: number) {
			return date >= this.#month && date < addMonths(this.#month, this.#count);
		}

		/** The day button for a date, in the month it belongs to. */
		#day(date: number) {
			return (
				this.querySelector<HTMLElement>(`[data-date="${iso(date)}"]:not([data-outside-month])`) ??
				this.querySelector<HTMLElement>(`[data-date="${iso(date)}"]`)
			);
		}

		#onClick = (event: Event) => {
			const target = event.target as Element;
			const step = target.closest<HTMLButtonElement>(".ui-calendar-step");
			if (step) {
				this.#focus = undefined;
				this.#show(addMonths(this.#month, Number(step.dataset.step)));
				return;
			}
			const day = target.closest<HTMLButtonElement>(".ui-calendar-day");
			const date = parse(day?.dataset.date);
			if (day && !day.disabled && date !== undefined) this.#pick(date);
		};

		/** With a range's first day picked, the range follows the pointer. */
		#onHover = (event: PointerEvent) => {
			const at = `${event.clientX},${event.clientY}`;
			const moved = at !== this.#pointer;
			this.#pointer = at;
			if (!moved || this.#anchor === undefined) return;
			const day = (event.target as Element).closest?.<HTMLButtonElement>(".ui-calendar-day");
			const date = parse(day?.dataset.date);
			if (!day || day.disabled || date === undefined || date === this.#target) return;
			this.#target = date;
			this.#mark();
		};

		/** Picking a month or a year in a heading shows it; the pick stays inside the calendar. */
		#onCaption = (event: Event) => {
			const select = (event.target as Element).closest?.(".ui-calendar-select");
			if (!(select instanceof HTMLSelectElement)) return;
			event.stopPropagation();
			if (event.type !== "change") return;
			const index = Number(select.dataset.index) || 0;
			const shown = yearMonth(addMonths(this.#month, index))!;
			const part = select.dataset.part;
			const to = clampMonth(
				{
					year: part === "year" ? Number(select.value) : shown.year,
					month: part === "month" ? Number(select.value) : shown.month,
				},
				yearMonth(parse(this.dataset.min)),
				yearMonth(parse(this.dataset.max)),
			);
			this.#focus = undefined;
			// A later month's lists move the first month as far.
			this.#show(addMonths(Date.UTC(to.year, to.month - 1, 1), -index));
			this.querySelector<HTMLElement>(
				`.ui-calendar-select[data-part="${part}"][data-index="${index}"]`,
			)?.focus();
		};

		/** The month and year lists of a month's heading. */
		#caption(month: number, index: number, locale: string) {
			const shown = yearMonth(month)!;
			const { months, years } = caption(
				shown,
				new Date(today()).getUTCFullYear(),
				locale,
				yearMonth(parse(this.dataset.min)),
				yearMonth(parse(this.dataset.max)),
			);
			const list = (
				part: string,
				label: string,
				items: ReadonlyArray<{ value: number; label: string; disabled?: boolean }>,
				value: number,
			) => {
				const select = document.createElement("select");
				select.className = "ui-select ui-calendar-select";
				select.dataset.part = part;
				select.dataset.index = String(index);
				select.setAttribute("aria-label", label);
				for (const item of items) {
					const option = new Option(item.label, String(item.value), false, item.value === value);
					option.disabled = item.disabled === true;
					select.appendChild(option);
				}
				return select;
			};
			const monthList = list("month", this.dataset.monthLabel ?? "Month", months, shown.month);
			monthList.dataset.searchable = "false";
			return [
				monthList,
				list(
					"year",
					this.dataset.yearLabel ?? "Year",
					years.map((year) => ({ value: year, label: String(year) })),
					shown.year,
				),
			];
		}

		#onKey = (event: KeyboardEvent) => {
			const day = (event.target as Element).closest<HTMLElement>(".ui-calendar-day");
			const from = parse(day?.dataset.date);
			if (from === undefined) return;
			if (event.key === "Escape" && this.#anchor !== undefined) {
				// Lets go of the range's first day, and keeps a popover around it open.
				event.preventDefault();
				event.stopPropagation();
				this.release();
				return;
			}
			const weekday = (new Date(from).getUTCDay() - weekStart(this.#locale) + 7) % 7;
			const moves: Record<string, () => number> = {
				ArrowLeft: () => from - DAY,
				ArrowRight: () => from + DAY,
				ArrowUp: () => from - 7 * DAY,
				ArrowDown: () => from + 7 * DAY,
				Home: () => from - weekday * DAY,
				End: () => from + (6 - weekday) * DAY,
				PageUp: () => addMonths(from, event.shiftKey ? -12 : -1),
				PageDown: () => addMonths(from, event.shiftKey ? 12 : 1),
			};
			const move = moves[inlineKey(event)];
			if (!move) return;
			event.preventDefault();
			const to = move();
			this.#focus = to;
			if (this.#anchor !== undefined && this.#allowed(to)) this.#target = to;
			if (!this.#shows(to))
				this.#show(to < this.#month ? to : addMonths(monthStart(to), 1 - this.#count));
			else this.#draw();
			this.#day(to)?.focus();
		};

		#pick(date: number) {
			this.#focus = date;
			if (this.#range && this.#anchor === undefined) {
				this.#anchor = this.#target = date;
				this.#mark();
				return;
			}
			const [start, end] = this.#range ? ordered(this.#anchor, date)! : [date, date];
			this.#anchor = this.#target = undefined;
			const detail = this.#range ? { start: iso(start), end: iso(end) } : { value: iso(date) };
			for (const [key, value] of Object.entries(detail)) this.dataset[key] = value;
			const hidden = [...this.querySelectorAll<HTMLInputElement>(":scope > input[type=hidden]")];
			for (const input of hidden)
				input.value = this.#range
					? input.dataset.end === "end"
						? iso(end)
						: iso(start)
					: iso(date);
			// A date picker's field fires these for its calendar.
			if (!this.closest(".ui-date-picker"))
				for (const type of ["input", "change"])
					for (const target of hidden.length ? hidden : [this])
						target.dispatchEvent(new Event(type, { bubbles: true }));
			this.dispatchEvent(new CustomEvent("calendarpick", { bubbles: true, detail }));
			this.#day(date)?.focus();
		}

		get #locale() {
			return this.dataset.locale || navigator.language;
		}

		/** Marks the days of the range: the one in progress, or the one picked. */
		#mark() {
			if (!this.#range) return;
			const picked = ordered(parse(this.dataset.start), parse(this.dataset.end));
			const shown = ordered(this.#anchor, this.#target) ?? picked;
			for (const day of this.querySelectorAll<HTMLButtonElement>(".ui-calendar-day")) {
				const date = parse(day.dataset.date)!;
				const own = !day.hasAttribute("data-outside-month");
				const inPicked = own && picked !== undefined && date >= picked[0] && date <= picked[1];
				const inShown = own && shown !== undefined && date >= shown[0] && date <= shown[1];
				day.toggleAttribute("data-selected", inPicked);
				day.toggleAttribute("data-in-range", inShown);
				day.toggleAttribute("data-range-start", inShown && date === shown![0]);
				day.toggleAttribute("data-range-end", inShown && date === shown![1]);
				day.parentElement?.setAttribute("aria-selected", String(inPicked));
			}
			this.toggleAttribute("data-picking", this.#anchor !== undefined);
		}

		#draw() {
			const host = this.querySelector<HTMLElement>(":scope > .ui-calendar-months");
			if (!host) return;
			const locale = this.#locale;
			const month = this.#month;
			const count = this.#count;
			const value = this.#value;
			const now = today();
			const start = weekStart(locale);
			const focus =
				this.#focus !== undefined && this.#shows(this.#focus)
					? this.#focus
					: value !== undefined && this.#shows(value)
						? value
						: this.#shows(now)
							? now
							: month;
			const format = (options: Intl.DateTimeFormatOptions) =>
				new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
			const weekday = format({ weekday: "short" });
			const weekdayLong = format({ weekday: "long" });
			const label = format({ dateStyle: "full" });
			const title = format({ month: "long", year: "numeric" });
			const months = Array.from({ length: count }, (_, index) => {
				const shown = addMonths(month, index);
				const next = addMonths(shown, 1);
				const first = shown - ((new Date(shown).getUTCDay() - start + 7) % 7) * DAY;
				const heard = document.createElement("span");
				heard.className = "ui-sr-only";
				heard.setAttribute("aria-live", "polite");
				heard.textContent = title.format(shown);
				const heading = document.createElement("div");
				heading.className = "ui-calendar-title";
				for (const child of [heard, ...this.#caption(shown, index, locale)])
					heading.appendChild(child);

				const grid = document.createElement("table");
				grid.className = "ui-calendar-grid";
				grid.setAttribute("role", "grid");
				grid.setAttribute("aria-label", heard.textContent);
				if (this.#range) grid.setAttribute("aria-multiselectable", "true");
				const head = grid.createTHead().insertRow();
				for (let i = 0; i < 7; i++) {
					const cell = document.createElement("th");
					cell.className = "ui-calendar-weekday";
					cell.scope = "col";
					cell.abbr = weekdayLong.format(first + i * DAY);
					cell.textContent = weekday.format(first + i * DAY);
					head.appendChild(cell);
				}
				const body = grid.createTBody();
				for (let week = first; week < next; week += 7 * DAY) {
					const row = body.insertRow();
					for (let date = week; date < week + 7 * DAY; date += DAY) {
						const cell = row.insertCell();
						cell.className = "ui-calendar-cell";
						const day = document.createElement("button");
						day.type = "button";
						day.className = "ui-calendar-day";
						day.dataset.date = iso(date);
						day.textContent = String(new Date(date).getUTCDate());
						day.setAttribute("aria-label", label.format(date));
						const own = date >= shown && date < next;
						day.tabIndex = own && date === focus ? 0 : -1;
						day.disabled = !this.#allowed(date);
						if (date === now) day.dataset.today = "";
						if (!this.#range && date === value) {
							day.dataset.selected = "";
							day.setAttribute("aria-pressed", "true");
						}
						if (!own) day.dataset.outsideMonth = "";
						cell.appendChild(day);
					}
				}
				const part = document.createElement("div");
				part.className = "ui-calendar-month";
				part.appendChild(heading);
				part.appendChild(grid);
				return part;
			});
			host.replaceChildren(...months);
			this.#mark();

			const [previous, following] = this.querySelectorAll<HTMLButtonElement>(".ui-calendar-step");
			const min = parse(this.dataset.min);
			const max = parse(this.dataset.max);
			if (previous) previous.disabled = min !== undefined && month <= monthStart(min);
			if (following) following.disabled = max !== undefined && addMonths(month, count) > max;
			showRange(this);
		}
	};

/** Draws every `<ui-calendar>`, now and as more arrive. */
export const defineCalendar = (): void => {
	if (!customElements.get("ui-calendar")) customElements.define("ui-calendar", defineElement());
};

interface PickerParts {
	readonly field: HTMLInputElement;
	readonly popup: HTMLElement;
	readonly calendar: HTMLElement;
}

const pickerOf = (from: Element | null): PickerParts | undefined => {
	const picker = from?.closest?.(".ui-date-picker");
	const field = picker?.querySelector<HTMLInputElement>(
		":scope > .ui-input-group > .ui-input-group-control",
	);
	const popup = picker?.querySelector<HTMLElement>(":scope > .ui-date-picker-popup");
	const calendar = popup?.querySelector<HTMLElement>(".ui-calendar");
	return field && popup && calendar ? { field, popup, calendar } : undefined;
};

/** What the field holds, read loosely: a day, a month to show, or nothing. */
const typedIn = ({ field, calendar }: PickerParts) =>
	parseTyped(
		field.value,
		calendar.dataset.locale || navigator.language,
		new Date(today()).getUTCFullYear(),
		yearMonth(parse(`${calendar.dataset.month}-01`))?.month,
	);

const dayOf = (typed: ReturnType<typeof parseTyped>) =>
	typed?.day === undefined ? undefined : Date.UTC(typed.year, typed.month - 1, typed.day);

/** Shows what the field holds in the calendar: its day picked, or its month on show. */
const follow = (parts: PickerParts) => {
	const typed = typedIn(parts);
	if (!typed) return false;
	const day = dayOf(typed);
	if (day !== undefined) parts.calendar.dataset.value = iso(day);
	else delete parts.calendar.dataset.value;
	parts.calendar.dataset.month = iso(Date.UTC(typed.year, typed.month - 1, 1)).slice(0, 7);
	return true;
};

/**
 * A date picker's calendar, as it opens, shows what's typed in its field, and
 * takes focus unless the field keeps it for typing. A date range picker's
 * calendar takes focus as it opens, and lets go of a half-picked range as it closes.
 */
export const onDatePickerToggle = (event: Event): void => {
	const popup = event.target as HTMLElement;
	if (!popup.classList?.contains("ui-date-picker-popup")) return;
	const opened = (event as ToggleEvent).newState === "open";
	if (popup.parentElement?.classList.contains("ui-date-range-picker")) {
		const calendar = popup.querySelector<HTMLElement & { release?: () => void }>(".ui-calendar");
		if (!opened) calendar?.release?.();
		else calendar?.querySelector<HTMLElement>('.ui-calendar-day[tabindex="0"]')?.focus();
		return;
	}
	if (!opened) return;
	const parts = pickerOf(popup);
	if (!parts) return;
	if (!follow(parts)) delete parts.calendar.dataset.value;
	if (document.activeElement !== parts.field)
		parts.calendar.querySelector<HTMLElement>('.ui-calendar-day[tabindex="0"]')?.focus();
};

/** Typing in a date picker opens its calendar on what's typed: "24 Dec", "dec 2026", "12/24". */
export const onDatePickerInput = (event: Event): void => {
	const parts = pickerOf(event.target as Element);
	if (!parts || event.target !== parts.field || !follow(parts)) return;
	if (!parts.popup.matches(":popover-open")) parts.popup.showPopover();
};

/** In a date picker's field, Arrow Down moves into the calendar and Enter closes it. */
export const onDatePickerKey = (event: KeyboardEvent): void => {
	const parts = pickerOf(event.target as Element);
	if (!parts || event.target !== parts.field) return;
	const open = parts.popup.matches(":popover-open");
	if (event.key === "ArrowDown") {
		event.preventDefault();
		if (!open) parts.popup.showPopover();
		parts.calendar.querySelector<HTMLElement>('.ui-calendar-day[tabindex="0"]')?.focus();
	} else if (event.key === "Enter" && open) parts.popup.hidePopover();
};

/** A date typed loosely is written back as `YYYY-MM-DD` before anyone sees the change. */
export const onDatePickerChange = (event: Event): void => {
	const parts = pickerOf(event.target as Element);
	if (!parts || event.target !== parts.field) return;
	const day = dayOf(typedIn(parts));
	if (day !== undefined && parts.field.value !== iso(day)) parts.field.value = iso(day);
};

/** A pick in a date picker's calendar fills its field and closes the popover. */
export const onCalendarPick = (event: Event): void => {
	const ranged = (event.target as Element).closest(".ui-date-range-picker");
	if (ranged) {
		ranged.querySelector<HTMLElement>(".ui-date-picker-popup")?.hidePopover();
		ranged.querySelector<HTMLElement>(".ui-date-range-picker-trigger")?.focus();
		return;
	}
	const picker = (event.target as Element).closest(".ui-date-picker");
	const field = picker?.querySelector<HTMLInputElement>(".ui-input-group-control");
	if (!picker || !field) return;
	field.value = (event as CustomEvent<{ value: string }>).detail.value;
	for (const type of ["input", "change"]) field.dispatchEvent(new Event(type, { bubbles: true }));
	picker.querySelector<HTMLElement>(".ui-date-picker-popup")?.hidePopover();
	field.focus();
};
