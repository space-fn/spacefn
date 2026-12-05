/**
 * Opens the Kit's own list for a `.ui-select` instead of the browser's picker,
 * so it looks the same everywhere. The `<select>` keeps the value: a pick sets
 * it and fires `input` and `change`, so forms, Datastar and a Page's `.on` see
 * a plain select. A select with `multiple` or a `size` is left to the browser.
 *
 * A long list gets a search field, and a very long one draws only the rows in
 * view, so a few thousand options open as fast as ten.
 */

/** Options from which the list has a search field, unless `data-searchable` says otherwise. */
const searchFrom = 10;
/** Options from which only the rows in view are drawn. */
const virtualFrom = 150;
/** Rows drawn beyond each edge of the view, so a fast scroll shows no gap. */
const overscan = 8;

type Row =
	| { readonly kind: "label"; readonly text: string }
	| {
			readonly kind: "option";
			readonly index: number;
			readonly text: string;
			readonly disabled: boolean;
			readonly placeholder: boolean;
	  };
type Option = Extract<Row, { kind: "option" }>;

let popup: HTMLElement | undefined;
let search: HTMLInputElement | undefined;
let listbox: HTMLElement | undefined;
let empty: HTMLElement | undefined;
let owner: HTMLSelectElement | undefined;
let all: Row[] = [];
let shown: Row[] = [];
/** The highlighted row's place in `shown`, or -1. */
let at = -1;
let rowHeight = 0;
let virtual = false;
/** Each shown option's place among the shown options, for `aria-posinset`. */
let positions = new Map<Row, number>();

const enhanced = (target: EventTarget | null): HTMLSelectElement | undefined =>
	target instanceof HTMLSelectElement &&
	target.classList.contains("ui-select") &&
	!target.multiple &&
	target.size <= 1
		? target
		: undefined;

const popupOf = () => {
	if (popup?.isConnected) return popup;
	popup = document.createElement("div");
	popup.className = "ui-menu ui-select-popup";
	popup.popover = "manual";
	search = document.createElement("input");
	search.className = "ui-select-search";
	search.type = "text";
	search.placeholder = "Search…";
	search.autocomplete = "off";
	search.spellcheck = false;
	search.setAttribute("aria-label", "Search options");
	search.setAttribute("aria-controls", "ui-select-list");
	search.setAttribute("aria-autocomplete", "list");
	search.addEventListener("input", () => filter(search?.value ?? ""));
	search.addEventListener("keydown", onSearchKey);
	listbox = document.createElement("div");
	listbox.className = "ui-select-options";
	listbox.id = "ui-select-list";
	listbox.setAttribute("role", "listbox");
	listbox.addEventListener("scroll", () => virtual && draw());
	empty = document.createElement("div");
	empty.className = "ui-select-empty";
	empty.textContent = "No results.";
	popup.append(search, empty, listbox);
	// Clicks keep focus where it is, except in the search field.
	popup.addEventListener("mousedown", (event) => {
		if (event.target !== search) event.preventDefault();
	});
	popup.addEventListener("click", onPopupClick);
	popup.addEventListener("focusout", (event) => {
		const next = event.relatedTarget as Node | null;
		if (next !== owner && !popup?.contains(next)) close();
	});
	document.body.append(popup);
	return popup;
};

const options = () => shown.filter((row): row is Option => row.kind === "option");
const isPickable = (row: Row | undefined): row is Option => row?.kind === "option" && !row.disabled;
const rowId = (row: Option) => `${owner?.id || "ui-select"}-option-${row.index}`;
/** Who holds focus while the list is open: the search field, or the select itself. */
const focused = () => (search?.isConnected && !search.hidden ? search : owner);

const rowOf = (row: Row, i: number): HTMLElement => {
	const item = document.createElement("div");
	if (row.kind === "label") {
		item.className = "ui-menu-label";
		item.textContent = row.text;
	} else {
		item.className = "ui-menu-item";
		item.id = rowId(row);
		item.setAttribute("role", "option");
		item.dataset.row = String(i);
		item.textContent = row.text;
		item.setAttribute("aria-selected", String(owner?.selectedIndex === row.index));
		if (row.disabled) item.setAttribute("aria-disabled", "true");
		if (row.placeholder) item.dataset.placeholder = "";
		if (i === at) item.setAttribute("data-highlighted", "");
	}
	return item;
};

/** Draws the rows: all of them, or, for a long list, those in view. */
const draw = () => {
	if (!listbox) return;
	if (!virtual) {
		listbox.replaceChildren(...shown.map(rowOf));
		return;
	}
	const first = Math.max(0, Math.floor(listbox.scrollTop / rowHeight) - overscan);
	const last = Math.min(
		shown.length,
		Math.ceil((listbox.scrollTop + listbox.clientHeight) / rowHeight) + overscan,
	);
	// One box as tall as every row stays in place: replacing it would let WebKit reset the scroll.
	let space = listbox.firstElementChild as HTMLElement | null;
	if (!space?.classList.contains("ui-select-window")) {
		space = document.createElement("div");
		space.className = "ui-select-window";
		listbox.replaceChildren(space);
	}
	space.style.blockSize = `${shown.length * rowHeight}px`;
	const rows: HTMLElement[] = [];
	const count = positions.size;
	for (let i = first; i < last; i++) {
		const row = shown[i] as Row;
		const item = rowOf(row, i);
		item.style.insetBlockStart = `${i * rowHeight}px`;
		item.style.blockSize = `${rowHeight}px`;
		if (row.kind === "option") {
			item.setAttribute("aria-setsize", String(count));
			item.setAttribute("aria-posinset", String((positions.get(row) ?? 0) + 1));
		}
		rows.push(item);
	}
	space.replaceChildren(...rows);
};

/** One option row's height, measured once per list, for drawing only the rows in view. */
const measure = () => {
	if (!listbox) return;
	const probe = rowOf(
		{ kind: "option", index: -1, text: "Mg", disabled: false, placeholder: false },
		-1,
	);
	listbox.replaceChildren(probe);
	rowHeight = probe.offsetHeight || 32;
};

const highlight = (i: number) => {
	at = i;
	const row = shown[i];
	const holder = focused();
	if (isPickable(row)) holder?.setAttribute("aria-activedescendant", rowId(row));
	else holder?.removeAttribute("aria-activedescendant");
	if (!listbox) return;
	if (virtual && i >= 0) {
		const top = i * rowHeight;
		if (top < listbox.scrollTop) listbox.scrollTop = top;
		else if (top + rowHeight > listbox.scrollTop + listbox.clientHeight)
			listbox.scrollTop = top + rowHeight - listbox.clientHeight;
		draw();
		return;
	}
	for (const item of listbox.querySelectorAll<HTMLElement>('[role="option"]'))
		item.toggleAttribute("data-highlighted", item.dataset.row === String(i));
	listbox.querySelector(`[data-row="${i}"]`)?.scrollIntoView({ block: "nearest" });
};

/** Shows the options whose label holds the query, with their group's label. */
const filter = (query: string) => {
	const needle = query.trim().toLowerCase();
	if (needle === "") shown = all;
	else {
		shown = [];
		let label: Row | undefined;
		for (const row of all) {
			if (row.kind === "label") label = row;
			else if (!row.placeholder && row.text.toLowerCase().includes(needle)) {
				if (label) shown.push(label);
				label = undefined;
				shown.push(row);
			}
		}
	}
	positions = new Map(options().map((row, i) => [row, i]));
	virtual = positions.size >= virtualFrom;
	listbox?.toggleAttribute("data-virtual", virtual);
	if (empty) empty.hidden = shown.length > 0;
	if (listbox) listbox.scrollTop = 0;
	at = -1;
	draw();
	const picked = shown.findIndex(
		(row) => row.kind === "option" && row.index === owner?.selectedIndex,
	);
	highlight(isPickable(shown[picked]) ? picked : shown.findIndex(isPickable));
};

const rowsOf = (select: HTMLSelectElement): Row[] => {
	const rows: Row[] = [];
	let group: HTMLOptGroupElement | undefined;
	[...select.options].forEach((option, index) => {
		const parent = option.parentElement;
		if (parent instanceof HTMLOptGroupElement && parent !== group)
			rows.push({ kind: "label", text: parent.label });
		group = parent instanceof HTMLOptGroupElement ? parent : undefined;
		rows.push({
			kind: "option",
			index,
			text: option.label,
			disabled: option.disabled || group?.disabled === true,
			placeholder: option.value === "",
		});
	});
	return rows;
};

const place = () => {
	if (!popup || !owner) return;
	const box = owner.getBoundingClientRect();
	const room = innerHeight - box.bottom;
	const above = room < Math.min(popup.scrollHeight, 288) + 8 && box.top > room;
	popup.style.minInlineSize = `${box.width}px`;
	popup.style.left = `${Math.max(4, Math.min(box.left, innerWidth - popup.offsetWidth - 4))}px`;
	popup.style.top = above ? "" : `${box.bottom + 4}px`;
	popup.style.bottom = above ? `${innerHeight - box.top + 4}px` : "";
	popup.style.maxBlockSize = `${Math.min(384, Math.max(120, (above ? box.top : room) - 12))}px`;
};

const isSearchable = (select: HTMLSelectElement) =>
	select.dataset.searchable === "true" ||
	(select.dataset.searchable !== "false" && select.options.length >= searchFrom);

const open = (select: HTMLSelectElement, query = "") => {
	const list = popupOf();
	owner = select;
	all = rowsOf(select);
	const searchable = isSearchable(select);
	if (search) {
		search.hidden = !searchable;
		search.value = searchable ? query : "";
	}
	// The list sits on <body>: give it the select's scheme, so a dark region's select opens a dark list.
	list.style.colorScheme = getComputedStyle(select).colorScheme;
	list.style.inlineSize = "";
	listbox?.setAttribute("aria-label", select.labels?.[0]?.textContent?.trim() || "Options");
	select.setAttribute("aria-expanded", "true");
	select.setAttribute("aria-controls", "ui-select-list");
	if (!list.matches(":popover-open")) list.showPopover();
	measure();
	filter(search?.value ?? "");
	place();
	if (virtual) draw();
	// Its width stays put while the search narrows the list.
	list.style.inlineSize = `${list.offsetWidth}px`;
	if (searchable) search?.focus({ preventScroll: true });
	highlight(at);
};

const close = () => {
	const select = owner;
	owner = undefined;
	if (select && popup?.contains(document.activeElement)) select.focus({ preventScroll: true });
	if (popup?.matches(":popover-open")) popup.hidePopover();
	select?.setAttribute("aria-expanded", "false");
	select?.removeAttribute("aria-activedescendant");
	search?.removeAttribute("aria-activedescendant");
};

const isOpen = (select: HTMLSelectElement) =>
	owner === select && popup?.matches(":popover-open") === true;

const pick = (row: Row | undefined) => {
	const select = owner;
	if (!select || !isPickable(row)) return;
	close();
	select.focus({ preventScroll: true });
	if (select.selectedIndex === row.index) return;
	select.selectedIndex = row.index;
	for (const type of ["input", "change"]) select.dispatchEvent(new Event(type, { bubbles: true }));
};

function onPopupClick(event: Event) {
	const item = (event.target as Element).closest<HTMLElement>('[role="option"]');
	if (item) pick(shown[Number(item.dataset.row)]);
}

/** Moves the highlight by a key, over the rows that can be picked; true when the key was one. */
const move = (key: string): boolean => {
	const pickable = shown.flatMap((row, i) => (isPickable(row) ? [i] : []));
	const now = pickable.indexOf(at);
	const to: Record<string, number | undefined> = {
		ArrowDown: pickable[Math.min(now + 1, pickable.length - 1)],
		ArrowUp: pickable[Math.max(now - 1, 0)],
		Home: pickable[0],
		End: pickable.at(-1),
		PageDown: pickable[Math.min(now + 10, pickable.length - 1)],
		PageUp: pickable[Math.max(now - 10, 0)],
	};
	if (!(key in to)) return false;
	if (to[key] !== undefined) highlight(to[key]);
	return true;
};

function onSearchKey(event: KeyboardEvent) {
	const key = event.key;
	// Home and End move the caret in the field.
	if (key !== "Home" && key !== "End" && move(key)) event.preventDefault();
	else if (key === "Enter") {
		event.preventDefault();
		pick(shown[at]);
	} else if (key === "Escape") {
		event.preventDefault();
		close();
	} else if (key === "Tab") {
		// Back on the select first, so Tab moves on from there.
		owner?.focus({ preventScroll: true });
		close();
	}
}

/** Pressing a select opens the Kit's list in place of the browser's. */
export const onSelectPointerDown = (event: PointerEvent): void => {
	const select = enhanced(event.target);
	if (!select) {
		if (owner && !popup?.contains(event.target as Node)) close();
		return;
	}
	if (event.button !== 0 || select.disabled) return;
	event.preventDefault();
	select.focus();
	if (isOpen(select)) close();
	else open(select);
};

/** Some browsers open their picker on mousedown, after pointerdown: stop that too. */
export const onSelectMouseDown = (event: MouseEvent): void => {
	if (enhanced(event.target)) event.preventDefault();
};

/** The keys a listbox has: arrows, Home/End, Enter or Space to pick, Escape to close. */
export const onSelectKey = (event: KeyboardEvent): void => {
	const select = enhanced(event.target);
	if (!select || select.disabled) return;
	const key = event.key;
	if (!isOpen(select)) {
		if (["ArrowDown", "ArrowUp", "Enter", " "].includes(key) || (key === "F4" && !event.altKey)) {
			event.preventDefault();
			open(select);
		} else if (
			isSearchable(select) &&
			key.length === 1 &&
			!event.ctrlKey &&
			!event.metaKey &&
			!event.altKey
		) {
			// Typing on a searchable select opens it with what's typed as the search.
			event.preventDefault();
			open(select, key);
		}
		return;
	}
	if (move(key)) event.preventDefault();
	else if (key === "Enter" || key === " ") {
		event.preventDefault();
		pick(shown[at]);
	} else if (key === "Escape") {
		event.preventDefault();
		close();
	} else if (key === "Tab") close();
	else if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
		// Typing jumps to the next option that starts with the letter.
		event.preventDefault();
		const letter = key.toLowerCase();
		const order = [...shown.keys()].map((i) => (i + at + 1) % shown.length);
		const next = order.find((i) => {
			const row = shown[i];
			return isPickable(row) && row.text.trim().toLowerCase().startsWith(letter);
		});
		if (next !== undefined) highlight(next);
	}
};

/** Focus leaving the select, other than into its list, closes the list. */
export const onSelectFocusOut = (event: FocusEvent): void => {
	if (!owner || event.target !== owner) return;
	if (!popup?.contains(event.relatedTarget as Node | null)) close();
};

/** The page scrolling or resizing keeps the list on its select. */
export const onSelectReflow = (event: Event): void => {
	if (!owner || (event.target instanceof Node && popup?.contains(event.target))) return;
	if (owner.isConnected) place();
	else close();
};
