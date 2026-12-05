/**
 * Opens the Kit's own list for a `.ui-select` instead of the browser's picker,
 * so it looks the same everywhere. The `<select>` keeps the value: a pick sets
 * it and fires `input` and `change`, so forms, Datastar and a Page's `.on` see
 * a plain select. A select with `multiple` or a `size` is left to the browser.
 */

let popup: HTMLElement | undefined;
let owner: HTMLSelectElement | undefined;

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
	popup.id = "ui-select-list";
	popup.popover = "manual";
	popup.setAttribute("role", "listbox");
	popup.addEventListener("mousedown", (event) => event.preventDefault());
	popup.addEventListener("click", onPopupClick);
	document.body.append(popup);
	return popup;
};

const items = () => [...(popup?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
const enabled = () => items().filter((item) => !item.hasAttribute("aria-disabled"));
const highlighted = () => items().find((item) => item.hasAttribute("data-highlighted"));

const highlight = (item: HTMLElement | undefined) => {
	for (const each of items()) each.toggleAttribute("data-highlighted", each === item);
	if (item) {
		owner?.setAttribute("aria-activedescendant", item.id);
		item.scrollIntoView({ block: "nearest" });
	} else owner?.removeAttribute("aria-activedescendant");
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
	popup.style.maxBlockSize = `${Math.max(120, (above ? box.top : room) - 12)}px`;
};

const open = (select: HTMLSelectElement) => {
	const list = popupOf();
	owner = select;
	const id = select.id || "ui-select";
	const rows: HTMLElement[] = [];
	let group: HTMLOptGroupElement | undefined;
	[...select.options].forEach((option, i) => {
		const parent = option.parentElement;
		if (parent instanceof HTMLOptGroupElement && parent !== group) {
			const label = document.createElement("div");
			label.className = "ui-menu-label";
			label.textContent = parent.label;
			rows.push(label);
		}
		group = parent instanceof HTMLOptGroupElement ? parent : undefined;
		const item = document.createElement("div");
		item.className = "ui-menu-item";
		item.id = `${id}-option-${i}`;
		item.setAttribute("role", "option");
		item.dataset.index = String(i);
		item.textContent = option.label;
		item.setAttribute("aria-selected", String(option.selected));
		if (option.disabled || group?.disabled) item.setAttribute("aria-disabled", "true");
		if (option.value === "") item.dataset.placeholder = "";
		rows.push(item);
	});
	list.replaceChildren(...rows);
	// The list sits on <body>: give it the select's scheme, so a dark region's select opens a dark list.
	list.style.colorScheme = getComputedStyle(select).colorScheme;
	list.setAttribute("aria-label", select.labels?.[0]?.textContent?.trim() || "Options");
	select.setAttribute("aria-expanded", "true");
	select.setAttribute("aria-controls", list.id);
	if (!list.matches(":popover-open")) list.showPopover();
	place();
	highlight(items()[select.selectedIndex] ?? enabled()[0]);
};

const close = () => {
	if (popup?.matches(":popover-open")) popup.hidePopover();
	owner?.setAttribute("aria-expanded", "false");
	owner?.removeAttribute("aria-activedescendant");
	owner = undefined;
};

const isOpen = (select: HTMLSelectElement) =>
	owner === select && popup?.matches(":popover-open") === true;

const pick = (item: HTMLElement) => {
	const select = owner;
	if (!select || item.hasAttribute("aria-disabled")) return;
	const index = Number(item.dataset.index);
	close();
	if (select.selectedIndex === index) return;
	select.selectedIndex = index;
	for (const type of ["input", "change"]) select.dispatchEvent(new Event(type, { bubbles: true }));
};

function onPopupClick(event: Event) {
	const item = (event.target as Element).closest<HTMLElement>('[role="option"]');
	if (item) pick(item);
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
		}
		return;
	}
	const list = enabled();
	const at = list.indexOf(highlighted() as HTMLElement);
	const moves: Record<string, () => HTMLElement | undefined> = {
		ArrowDown: () => list[Math.min(at + 1, list.length - 1)],
		ArrowUp: () => list[Math.max(at - 1, 0)],
		Home: () => list[0],
		End: () => list.at(-1),
		PageDown: () => list[Math.min(at + 10, list.length - 1)],
		PageUp: () => list[Math.max(at - 10, 0)],
	};
	if (moves[key]) {
		event.preventDefault();
		highlight(moves[key]());
	} else if (key === "Enter" || key === " ") {
		event.preventDefault();
		const item = highlighted();
		if (item) pick(item);
	} else if (key === "Escape") {
		event.preventDefault();
		close();
	} else if (key === "Tab") close();
	else if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
		// Typing jumps to the next option that starts with the letter.
		event.preventDefault();
		const letter = key.toLowerCase();
		const next = [...list.slice(at + 1), ...list.slice(0, at + 1)].find((item) =>
			item.textContent?.trim().toLowerCase().startsWith(letter),
		);
		if (next) highlight(next);
	}
};

/** Focus leaving the select, or the page scrolling it away, closes its list. */
export const onSelectFocusOut = (event: FocusEvent): void => {
	if (owner && event.target === owner) close();
};

export const onSelectReflow = (event: Event): void => {
	if (!owner || (event.target instanceof Node && popup?.contains(event.target))) return;
	if (owner.isConnected) place();
	else close();
};
