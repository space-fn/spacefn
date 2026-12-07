/**
 * Picking a switcher's item marks it, shows it on the trigger, sets the hidden
 * input (firing `input` and `change`) and closes the menu. A link item then
 * goes where it points, as links do.
 */
export const onSwitcherPick = (event: Event): boolean => {
	const item = (event.target as Element).closest<HTMLElement>(".ui-switcher-item");
	const switcher = item?.closest<HTMLElement>(".ui-switcher");
	if (!item || !switcher || item.getAttribute("aria-disabled") === "true") return false;
	for (const other of switcher.querySelectorAll(".ui-switcher-item"))
		other.setAttribute("aria-checked", String(other === item));
	const trigger = switcher.querySelector(".ui-switcher-trigger");
	const mark = trigger?.querySelector(".ui-switcher-mark");
	const picked = item.querySelector(".ui-switcher-mark");
	if (mark && picked) mark.textContent = picked.textContent;
	const label = trigger?.querySelector(".ui-switcher-label");
	if (label) label.textContent = item.querySelector(".ui-switcher-item-label")?.textContent ?? "";
	const text = trigger?.querySelector(".ui-switcher-text");
	text?.querySelector(".ui-switcher-description")?.remove();
	const description = item.dataset.description;
	if (text && description) {
		const line = document.createElement("span");
		line.className = "ui-switcher-description";
		line.textContent = description;
		text.appendChild(line);
	}
	item.closest<HTMLElement>(".ui-switcher-menu")?.hidePopover();
	const input = switcher.querySelector<HTMLInputElement>(".ui-switcher-input");
	const value = item.dataset.value ?? "";
	if (input && input.value !== value) {
		input.value = value;
		input.dispatchEvent(new Event("input", { bubbles: true }));
		input.dispatchEvent(new Event("change", { bubbles: true }));
	}
	return true;
};
