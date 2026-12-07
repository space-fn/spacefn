const visibleItems = (list: Element) =>
	[...list.querySelectorAll<HTMLElement>(".ui-command-item")].filter((item) => !item.hidden);

const highlight = (input: HTMLInputElement, item: HTMLElement | undefined) => {
	const list = document.getElementById(input.getAttribute("aria-controls") ?? "");
	if (!list) return;
	for (const other of list.querySelectorAll(".ui-command-item"))
		other.setAttribute("aria-selected", String(other === item));
	if (item) {
		input.setAttribute("aria-activedescendant", item.id);
		item.scrollIntoView({ block: "nearest" });
	} else input.removeAttribute("aria-activedescendant");
};

/** Typing in a command palette's search filters its items. */
export const onCommandInput = (event: Event): boolean => {
	const input = event.target as HTMLInputElement;
	if (!input.classList?.contains("ui-command-input")) return false;
	const list = document.getElementById(input.getAttribute("aria-controls") ?? "");
	if (!list) return false;
	const words = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
	for (const item of list.querySelectorAll<HTMLElement>(".ui-command-item")) {
		const text = item.dataset.value ?? "";
		item.hidden = !words.every((word) => text.includes(word));
	}
	for (const group of list.querySelectorAll<HTMLElement>(".ui-command-group"))
		group.hidden = !group.querySelector(".ui-command-item:not([hidden])");
	const shown = visibleItems(list);
	list.toggleAttribute("data-empty", shown.length === 0);
	highlight(input, shown[0]);
	return true;
};

/** The arrow keys move through the items; Enter follows the highlighted one. */
export const onCommandKey = (event: KeyboardEvent): boolean => {
	const input = event.target as HTMLInputElement;
	if (!input.classList?.contains("ui-command-input")) return false;
	const list = document.getElementById(input.getAttribute("aria-controls") ?? "");
	if (!list) return false;
	const items = visibleItems(list);
	const at = items.findIndex((item) => item.getAttribute("aria-selected") === "true");
	if (event.key === "ArrowDown" || event.key === "ArrowUp") {
		event.preventDefault();
		const step = event.key === "ArrowDown" ? 1 : -1;
		highlight(input, items[(at + step + items.length) % items.length]);
		return true;
	}
	if (event.key === "Enter" && items[at]) {
		event.preventDefault();
		items[at]!.click();
		return true;
	}
	return false;
};

/** ⌘K or Ctrl+K opens the page's command palette. */
export const onCommandShortcut = (event: KeyboardEvent): boolean => {
	if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey)) return false;
	const dialog = document.querySelector<HTMLDialogElement>("dialog.ui-command-dialog");
	if (!dialog) return false;
	event.preventDefault();
	if (dialog.open) dialog.close();
	else {
		dialog.showModal();
		dialog.querySelector<HTMLInputElement>(".ui-command-input")?.focus();
	}
	return true;
};
