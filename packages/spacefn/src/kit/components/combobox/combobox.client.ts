import { drawWindow, measureRow, revealRow, virtualFrom } from "../../core/rows.client.ts";

/**
 * A Datastar combobox: typing filters its list, the arrow keys move through it
 * and Enter or a click picks. The server draws every item; the first time the
 * list is used it is read into memory and drawn from there, and a list of 150
 * matches or more draws only the rows in view.
 */

interface Item {
	readonly value: string;
	readonly label: string;
	readonly id: string;
}

/** What a list holds once read: its items, those shown, and the highlighted one's place in them. */
interface State {
	readonly items: ReadonlyArray<Item>;
	readonly check: Element | undefined;
	shown: ReadonlyArray<Item>;
	at: number;
	virtual: boolean;
	rowHeight: number;
}

interface Parts {
	readonly root: HTMLElement;
	readonly field: HTMLInputElement;
	readonly hidden: HTMLInputElement;
	readonly popup: HTMLElement;
	readonly list: HTMLElement;
	readonly empty: HTMLElement | null;
}

const states = new WeakMap<HTMLElement, State>();

const partsOf = (from: Element | null): Parts | undefined => {
	const root = from?.closest<HTMLElement>(".ui-combobox");
	const field = root?.querySelector<HTMLInputElement>('[role="combobox"]');
	const hidden = root?.querySelector<HTMLInputElement>(":scope > input[type=hidden]");
	const popup = root?.querySelector<HTMLElement>(":scope > .ui-combobox-popup");
	const list = popup?.querySelector<HTMLElement>(".ui-combobox-list");
	if (!root || !field || !hidden || !popup || !list) return undefined;
	return { root, field, hidden, popup, list, empty: popup.querySelector(".ui-combobox-empty") };
};

const labelOf = (option: Element) => option.textContent?.trim() ?? "";

/**
 * The list's items, read from the server's markup the first time, and again
 * when a morph has put fresh markup in place of what this drew.
 */
const stateOf = (parts: Parts): State => {
	const known = states.get(parts.list);
	if (known && parts.list.hasAttribute("data-drawn")) return known;
	const options = [...parts.list.querySelectorAll<HTMLElement>('[role="option"]')];
	const items = options.map((option) => ({
		value: option.dataset.value ?? "",
		label: labelOf(option),
		id: option.id,
	}));
	const state: State = {
		items,
		check: options[0]?.querySelector(".ui-menu-check")?.cloneNode(true) as Element | undefined,
		shown: items,
		at: -1,
		virtual: false,
		rowHeight: 0,
	};
	states.set(parts.list, state);
	parts.list.setAttribute("data-drawn", "");
	return state;
};

const rowOf = (parts: Parts, state: State, i: number): HTMLElement => {
	const item = state.shown[i] as Item;
	const row = document.createElement("div");
	row.className = "ui-menu-item";
	row.id = item.id;
	row.setAttribute("role", "option");
	row.dataset.value = item.value;
	row.dataset.row = String(i);
	row.setAttribute("aria-selected", String(item.value === parts.hidden.value));
	if (i === state.at) row.setAttribute("data-highlighted", "");
	row.append(item.label);
	if (state.check) row.appendChild(state.check.cloneNode(true));
	return row;
};

/** Draws the shown rows: all of them, or, for a long list, those in view. */
const draw = (parts: Parts, state: State) => {
	if (!state.virtual) {
		parts.list.replaceChildren(...state.shown.map((_, i) => rowOf(parts, state, i)));
		return;
	}
	const count = state.shown.length;
	drawWindow(parts.list, parts.popup, count, state.rowHeight, (i) => {
		const row = rowOf(parts, state, i);
		row.setAttribute("aria-setsize", String(count));
		row.setAttribute("aria-posinset", String(i + 1));
		return row;
	});
};

const highlight = (parts: Parts, state: State, i: number) => {
	state.at = i;
	const item = state.shown[i];
	if (item) parts.field.setAttribute("aria-activedescendant", item.id);
	else parts.field.removeAttribute("aria-activedescendant");
	if (state.virtual && item) {
		revealRow(parts.list, parts.popup, i, state.rowHeight);
		draw(parts, state);
		return;
	}
	for (const row of parts.list.querySelectorAll<HTMLElement>('[role="option"]'))
		row.toggleAttribute("data-highlighted", row.dataset.row === String(i));
	parts.list.querySelector(`[data-row="${i}"]`)?.scrollIntoView({ block: "nearest" });
};

/** Shows the items that hold `query`, every one when it's empty. */
const filter = (parts: Parts, state: State, query: string) => {
	const needle = query.trim().toLowerCase();
	state.shown =
		needle === ""
			? state.items
			: state.items.filter((item) => item.label.toLowerCase().includes(needle));
	state.virtual = state.shown.length >= virtualFrom;
	if (state.virtual && state.rowHeight === 0 && parts.popup.matches(":popover-open"))
		state.rowHeight = measureRow(parts.list, rowOf(parts, { ...state, at: -1 }, 0));
	if (parts.empty) parts.empty.hidden = state.shown.length > 0;
	parts.popup.scrollTop = 0;
	state.at = -1;
	draw(parts, state);
};

const pickedIndex = (parts: Parts, state: State) =>
	state.shown.findIndex((item) => item.value === parts.hidden.value);

/** Opens the list showing the items that hold `query`; on screen, so a long one can be measured. */
const open = (parts: Parts, state: State, query = "") => {
	if (!parts.popup.matches(":popover-open")) parts.popup.showPopover();
	parts.field.setAttribute("aria-expanded", "true");
	filter(parts, state, query);
};

/** Closes the list and puts the picked item's label back in the field. */
const close = (parts: Parts, state: State) => {
	if (parts.popup.matches(":popover-open")) parts.popup.hidePopover();
	parts.field.setAttribute("aria-expanded", "false");
	parts.field.removeAttribute("aria-activedescendant");
	state.at = -1;
	parts.field.value = state.items.find((item) => item.value === parts.hidden.value)?.label ?? "";
	filter(parts, state, "");
};

const pick = (parts: Parts, state: State, item: Item | undefined) => {
	if (!item) return;
	parts.hidden.value = item.value;
	close(parts, state);
	for (const type of ["input", "change"])
		parts.hidden.dispatchEvent(new Event(type, { bubbles: true }));
};

/** Typing in a combobox filters its list and opens it. */
export const onComboboxInput = (event: Event): void => {
	const field = event.target as HTMLElement;
	if (field.getAttribute?.("role") !== "combobox") return;
	const parts = partsOf(field);
	if (!parts) return;
	const state = stateOf(parts);
	open(parts, state, parts.field.value);
	highlight(parts, state, state.shown.length > 0 ? 0 : -1);
};

/** The arrow keys and Page Up/Down move through the list, Enter picks and Escape closes it. */
export const onComboboxKey = (event: KeyboardEvent): boolean => {
	const field = event.target as HTMLElement;
	if (field.getAttribute?.("role") !== "combobox") return false;
	const parts = partsOf(field);
	if (!parts) return false;
	const state = stateOf(parts);
	const isOpen = parts.popup.matches(":popover-open");
	const n = state.shown.length;
	const key = event.key;
	if (["ArrowDown", "ArrowUp", "PageDown", "PageUp"].includes(key)) {
		if (!isOpen && key.startsWith("Page")) return false;
		event.preventDefault();
		if (!isOpen) {
			open(parts, state);
			const picked = pickedIndex(parts, state);
			highlight(parts, state, picked >= 0 ? picked : key === "ArrowDown" ? 0 : n - 1);
			return true;
		}
		if (n === 0) return true;
		const at = state.at;
		const next =
			key === "ArrowDown"
				? (at + 1) % n
				: key === "ArrowUp"
					? (at < 0 ? n - 1 : at - 1 + n) % n
					: key === "PageDown"
						? Math.min(at + 10, n - 1)
						: Math.max(at - 10, 0);
		highlight(parts, state, next);
		return true;
	}
	if (key === "Enter" && isOpen && state.shown[state.at]) {
		event.preventDefault();
		pick(parts, state, state.shown[state.at]);
		return true;
	}
	if (key === "Escape" && isOpen) {
		event.preventDefault();
		close(parts, state);
		return true;
	}
	return false;
};

/** A click on an option picks it; one on the chevron opens or closes the list. */
export const onComboboxClick = (event: Event): boolean => {
	const target = event.target as Element;
	const parts = partsOf(target);
	if (!parts) return false;
	const state = stateOf(parts);
	const option = target.closest<HTMLElement>('[role="option"]');
	if (option) {
		pick(parts, state, state.shown[Number(option.dataset.row)]);
		return true;
	}
	if (!target.closest(".ui-input-group-button")) return false;
	if (parts.popup.matches(":popover-open")) close(parts, state);
	else {
		open(parts, state);
		highlight(parts, state, pickedIndex(parts, state));
	}
	parts.field.focus();
	return true;
};

/** Pressing in the list keeps focus in the field, so the list stays open for the click. */
export const onComboboxMouseDown = (event: MouseEvent): void => {
	const target = event.target as Element;
	if (target.closest(".ui-combobox-popup, .ui-combobox .ui-input-group-button"))
		event.preventDefault();
};

/** Focus leaving a combobox closes its list. */
export const onComboboxFocusOut = (event: FocusEvent): void => {
	const parts = partsOf(event.target as Element);
	if (!parts || parts.root.contains(event.relatedTarget as Node | null)) return;
	if (parts.field.getAttribute("aria-expanded") === "true") close(parts, stateOf(parts));
};

/** Scrolling a long list draws the rows that come into view. */
export const onComboboxScroll = (event: Event): void => {
	const popup = event.target;
	if (!(popup instanceof HTMLElement) || !popup.classList.contains("ui-combobox-popup")) return;
	const parts = partsOf(popup);
	const state = parts && states.get(parts.list);
	if (parts && state?.virtual) draw(parts, state);
};
