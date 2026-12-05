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
			this.#draw();
		}

		disconnectedCallback() {
			this.removeEventListener("click", this.#onClick);
			this.removeEventListener("keydown", this.#onKey);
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
			const title = document.createElement("div");
			title.className = "ui-calendar-title";
			title.setAttribute("aria-live", "polite");
			title.textContent = format({ month: "long", year: "numeric" }).format(month);

			const grid = document.createElement("table");
			grid.className = "ui-calendar-grid";
			grid.setAttribute("role", "grid");
			grid.setAttribute("aria-label", title.textContent);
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

/** A date picker's calendar, as it opens, shows the date typed in its field. */
export const onDatePickerToggle = (event: Event): void => {
	const popup = event.target as HTMLElement;
	if (!popup.classList?.contains("ui-date-picker-popup")) return;
	if ((event as ToggleEvent).newState !== "open") return;
	const field = popup.parentElement?.querySelector<HTMLInputElement>(".ui-input-group-control");
	const calendar = popup.querySelector<HTMLElement>(".ui-calendar");
	if (!field || !calendar) return;
	const date = parse(field.value.trim());
	if (date !== undefined) {
		calendar.dataset.value = iso(date);
		calendar.dataset.month = iso(date).slice(0, 7);
	} else {
		delete calendar.dataset.value;
	}
	calendar.querySelector<HTMLElement>('.ui-calendar-day[tabindex="0"]')?.focus();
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
