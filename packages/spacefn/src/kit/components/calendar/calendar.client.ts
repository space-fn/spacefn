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

/**
 * `<ui-calendar>`: draws `calendarNode`'s month in the browser, and keeps it in
 * step with its `data-*` attributes, so a morph that changes them redraws it.
 */
const defineElement = () =>
	class UiCalendar extends HTMLElement {
		static observedAttributes = ["data-value", "data-month", "data-min", "data-max", "data-locale"];
		/** The day the arrow keys move from. */
		#focus: number | undefined;

		connectedCallback() {
			this.addEventListener("click", this.#onClick);
			this.addEventListener("keydown", this.#onKey);
			this.addEventListener("input", this.#onCaption);
			this.addEventListener("change", this.#onCaption);
			this.#draw();
		}

		disconnectedCallback() {
			this.removeEventListener("click", this.#onClick);
			this.removeEventListener("keydown", this.#onKey);
			this.removeEventListener("input", this.#onCaption);
			this.removeEventListener("change", this.#onCaption);
		}

		attributeChangedCallback() {
			if (this.isConnected) this.#draw();
		}

		get #value() {
			return parse(this.dataset.value);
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

		/** Picking a month or a year in the heading shows it; the pick stays inside the calendar. */
		#onCaption = (event: Event) => {
			const select = (event.target as Element).closest?.<HTMLSelectElement>(".ui-calendar-select");
			if (!select) return;
			event.stopPropagation();
			if (event.type !== "change") return;
			const shown = yearMonth(this.#month)!;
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
			this.#show(Date.UTC(to.year, to.month - 1, 1));
			this.querySelector<HTMLElement>(`.ui-calendar-select[data-part="${part}"]`)?.focus();
		};

		/** The month and year lists of the heading, for the month on show. */
		#caption(month: number, locale: string) {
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
				select.setAttribute("aria-label", label);
				for (const item of items) {
					const option = new Option(item.label, String(item.value), false, item.value === value);
					option.disabled = item.disabled === true;
					select.append(option);
				}
				return select;
			};
			const monthList = list("month", "Month", months, shown.month);
			monthList.dataset.searchable = "false";
			return [
				monthList,
				list(
					"year",
					"Year",
					years.map((year) => ({ value: year, label: String(year) })),
					shown.year,
				),
			];
		}

		#onKey = (event: KeyboardEvent) => {
			const day = (event.target as Element).closest<HTMLElement>(".ui-calendar-day");
			const from = parse(day?.dataset.date);
			if (from === undefined) return;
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
			const move = moves[event.key];
			if (!move) return;
			event.preventDefault();
			const to = move();
			this.#focus = to;
			if (monthStart(to) !== this.#month) this.#show(to);
			else this.#draw();
			this.querySelector<HTMLElement>(`[data-date="${iso(to)}"]`)?.focus();
		};

		#pick(date: number) {
			const value = iso(date);
			this.#focus = date;
			this.dataset.value = value;
			const hidden = this.querySelector<HTMLInputElement>(":scope > input[type=hidden]");
			if (hidden) hidden.value = value;
			// A date picker's field fires these for its calendar.
			if (!this.closest(".ui-date-picker"))
				for (const type of ["input", "change"])
					(hidden ?? this).dispatchEvent(new Event(type, { bubbles: true }));
			this.dispatchEvent(new CustomEvent("calendarpick", { bubbles: true, detail: { value } }));
			this.querySelector<HTMLElement>(`[data-date="${value}"]`)?.focus();
		}

		get #locale() {
			return this.dataset.locale || navigator.language;
		}

		#draw() {
			const host = this.querySelector<HTMLElement>(":scope > .ui-calendar-month");
			if (!host) return;
			const locale = this.#locale;
			const month = this.#month;
			const value = this.#value;
			const now = today();
			const start = weekStart(locale);
			const next = addMonths(month, 1);
			const first = month - ((new Date(month).getUTCDay() - start + 7) % 7) * DAY;
			const inMonth = (date: number) => date >= month && date < next;
			const focus =
				this.#focus !== undefined && inMonth(this.#focus)
					? this.#focus
					: value !== undefined && inMonth(value)
						? value
						: inMonth(now)
							? now
							: month;
			const format = (options: Intl.DateTimeFormatOptions) =>
				new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
			const heard = document.createElement("span");
			heard.className = "ui-sr-only";
			heard.setAttribute("aria-live", "polite");
			heard.textContent = format({ month: "long", year: "numeric" }).format(month);
			const title = document.createElement("div");
			title.className = "ui-calendar-title";
			title.append(heard, ...this.#caption(month, locale));

			const grid = document.createElement("table");
			grid.className = "ui-calendar-grid";
			grid.setAttribute("role", "grid");
			grid.setAttribute("aria-label", heard.textContent);
			const head = grid.createTHead().insertRow();
			const weekday = format({ weekday: "short" });
			const weekdayLong = format({ weekday: "long" });
			for (let i = 0; i < 7; i++) {
				const cell = document.createElement("th");
				cell.className = "ui-calendar-weekday";
				cell.scope = "col";
				cell.abbr = weekdayLong.format(first + i * DAY);
				cell.textContent = weekday.format(first + i * DAY);
				head.append(cell);
			}
			const body = grid.createTBody();
			const label = format({ dateStyle: "full" });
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
					day.tabIndex = date === focus ? 0 : -1;
					day.disabled = !this.#allowed(date);
					if (date === now) day.dataset.today = "";
					if (date === value) {
						day.dataset.selected = "";
						day.setAttribute("aria-pressed", "true");
					}
					if (!inMonth(date)) day.dataset.outsideMonth = "";
					cell.append(day);
				}
			}
			host.replaceChildren(title, grid);

			const [previous, following] = this.querySelectorAll<HTMLButtonElement>(".ui-calendar-step");
			const min = parse(this.dataset.min);
			const max = parse(this.dataset.max);
			if (previous) previous.disabled = min !== undefined && month <= monthStart(min);
			if (following) following.disabled = max !== undefined && next > max;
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
 * takes focus unless the field keeps it for typing.
 */
export const onDatePickerToggle = (event: Event): void => {
	const popup = event.target as HTMLElement;
	if (!popup.classList?.contains("ui-date-picker-popup")) return;
	if ((event as ToggleEvent).newState !== "open") return;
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
	const picker = (event.target as Element).closest(".ui-date-picker");
	const field = picker?.querySelector<HTMLInputElement>(".ui-input-group-control");
	if (!picker || !field) return;
	field.value = (event as CustomEvent<{ value: string }>).detail.value;
	for (const type of ["input", "change"]) field.dispatchEvent(new Event(type, { bubbles: true }));
	picker.querySelector<HTMLElement>(".ui-date-picker-popup")?.hidePopover();
	field.focus();
};
