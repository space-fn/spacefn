interface Parts {
	readonly root: HTMLElement;
	readonly field: HTMLInputElement;
	readonly hidden: HTMLInputElement;
	readonly popup: HTMLElement;
	readonly empty: HTMLElement | null;
	readonly options: ReadonlyArray<HTMLElement>;
}

const partsOf = (from: Element | null): Parts | undefined => {
	const root = from?.closest<HTMLElement>(".ui-combobox");
	const field = root?.querySelector<HTMLInputElement>('[role="combobox"]');
	const hidden = root?.querySelector<HTMLInputElement>(":scope > input[type=hidden]");
	const popup = root?.querySelector<HTMLElement>(":scope > .ui-combobox-popup");
	if (!root || !field || !hidden || !popup) return undefined;
	return {
		root,
		field,
		hidden,
		popup,
		empty: popup.querySelector(".ui-combobox-empty"),
		options: [...popup.querySelectorAll<HTMLElement>('[role="option"]')],
	};
};

const shown = (parts: Parts) => parts.options.filter((option) => !option.hidden);
const labelOf = (option: Element) => option.textContent?.trim() ?? "";

const highlight = (parts: Parts, option: HTMLElement | undefined) => {
	for (const each of parts.options) each.toggleAttribute("data-highlighted", each === option);
	if (option) {
		parts.field.setAttribute("aria-activedescendant", option.id);
		option.scrollIntoView({ block: "nearest" });
	} else parts.field.removeAttribute("aria-activedescendant");
};

/** Shows the options that hold `query`, every one when it's empty. */
const filter = (parts: Parts, query: string) => {
	const needle = query.trim().toLowerCase();
	for (const option of parts.options)
		option.hidden = needle !== "" && !labelOf(option).toLowerCase().includes(needle);
	if (parts.empty) parts.empty.hidden = shown(parts).length > 0;
};

const open = (parts: Parts) => {
	if (!parts.popup.matches(":popover-open")) parts.popup.showPopover();
	parts.field.setAttribute("aria-expanded", "true");
};

/** Closes the list and puts the picked item's label back in the field. */
const close = (parts: Parts) => {
	if (parts.popup.matches(":popover-open")) parts.popup.hidePopover();
	parts.field.setAttribute("aria-expanded", "false");
	highlight(parts, undefined);
	const picked = parts.options.find((option) => option.dataset.value === parts.hidden.value);
	parts.field.value = picked ? labelOf(picked) : "";
	filter(parts, "");
};

const pick = (parts: Parts, option: HTMLElement) => {
	parts.hidden.value = option.dataset.value ?? "";
	for (const each of parts.options)
		each.setAttribute("aria-selected", each === option ? "true" : "false");
	close(parts);
	for (const type of ["input", "change"])
		parts.hidden.dispatchEvent(new Event(type, { bubbles: true }));
};

/** Typing in a combobox filters its list and opens it. */
export const onComboboxInput = (event: Event): void => {
	const field = event.target as HTMLElement;
	if (field.getAttribute?.("role") !== "combobox") return;
	const parts = partsOf(field);
	if (!parts) return;
	filter(parts, parts.field.value);
	open(parts);
	highlight(parts, shown(parts)[0]);
};

/** The arrow keys move through the list, Enter picks and Escape closes it. */
export const onComboboxKey = (event: KeyboardEvent): boolean => {
	const field = event.target as HTMLElement;
	if (field.getAttribute?.("role") !== "combobox") return false;
	const parts = partsOf(field);
	if (!parts) return false;
	const isOpen = parts.popup.matches(":popover-open");
	const options = shown(parts);
	const at = options.findIndex((option) => option.hasAttribute("data-highlighted"));
	if (event.key === "ArrowDown" || event.key === "ArrowUp") {
		event.preventDefault();
		if (!isOpen) {
			open(parts);
			const picked = options.find((option) => option.getAttribute("aria-selected") === "true");
			highlight(parts, picked ?? options[event.key === "ArrowDown" ? 0 : options.length - 1]);
			return true;
		}
		const n = options.length;
		const next = event.key === "ArrowDown" ? at + 1 : at < 0 ? n - 1 : at - 1 + n;
		if (n > 0) highlight(parts, options[next % n]);
		return true;
	}
	if (event.key === "Enter" && isOpen && options[at]) {
		event.preventDefault();
		pick(parts, options[at]);
		return true;
	}
	if (event.key === "Escape" && isOpen) {
		event.preventDefault();
		close(parts);
		return true;
	}
	return false;
};

/** A click on an option picks it; one on the chevron opens or closes the list. */
export const onComboboxClick = (event: Event): boolean => {
	const target = event.target as Element;
	const parts = partsOf(target);
	if (!parts) return false;
	const option = target.closest<HTMLElement>('[role="option"]');
	if (option) {
		pick(parts, option);
		return true;
	}
	if (!target.closest(".ui-input-group-button")) return false;
	if (parts.popup.matches(":popover-open")) close(parts);
	else {
		filter(parts, "");
		open(parts);
		highlight(
			parts,
			parts.options.find((each) => each.getAttribute("aria-selected") === "true"),
		);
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
	if (parts.field.getAttribute("aria-expanded") === "true") close(parts);
};
