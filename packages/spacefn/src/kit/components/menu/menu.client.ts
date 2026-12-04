const itemsOf = (menu: Element) =>
	[...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]')].filter(
		(item) => item.getAttribute("aria-disabled") !== "true",
	);

/** Focuses a native popover menu's first item as it opens. */
export const onMenuToggle = (event: Event): void => {
	const menu = event.target as HTMLElement;
	if (!menu.classList?.contains("ui-menu") || (event as ToggleEvent).newState !== "open") return;
	itemsOf(menu)[0]?.focus();
};

/** The arrow keys, Home, End and typeahead move through a menu's items. */
export const onMenuKey = (event: KeyboardEvent): boolean => {
	const menu = (event.target as Element).closest(".ui-menu[popover]");
	if (!menu) return false;
	const items = itemsOf(menu);
	const at = items.indexOf(document.activeElement as HTMLElement);
	const n = items.length;
	let next: number | undefined;
	if (event.key === "ArrowDown") next = (at + 1) % n;
	else if (event.key === "ArrowUp") next = (at - 1 + n) % n;
	else if (event.key === "Home") next = 0;
	else if (event.key === "End") next = n - 1;
	else if (event.key.length === 1 && /\S/.test(event.key)) {
		const key = event.key.toLowerCase();
		const from = items.slice(at + 1).concat(items.slice(0, at + 1));
		const match = from.find((item) => item.textContent?.trim().toLowerCase().startsWith(key));
		if (match) next = items.indexOf(match);
	}
	if (next === undefined || n === 0) return false;
	event.preventDefault();
	items[next]?.focus();
	return true;
};

/** Picking an item closes its menu. */
export const onMenuPick = (event: Event): boolean => {
	const item = (event.target as Element).closest<HTMLElement>(
		'.ui-menu[popover] [role="menuitem"]',
	);
	if (!item) return false;
	item.closest<HTMLElement>(".ui-menu")?.hidePopover();
	return true;
};
