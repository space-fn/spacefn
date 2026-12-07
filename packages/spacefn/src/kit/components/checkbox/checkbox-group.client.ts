/**
 * Keeps a checkbox group's "all" box in step on a Datastar page: it picks
 * every enabled box or none, and shows a dash while only some are picked. A
 * Page keeps the picked values in its Model instead.
 */

const syncAll = (group: Element) => {
	const boxes = [
		...group.querySelectorAll<HTMLInputElement>(".ui-checkbox-group-items .ui-checkbox:enabled"),
	];
	const count = boxes.filter((box) => box.checked).length;
	for (const all of group.querySelectorAll<HTMLInputElement>(".ui-checkbox-group-all")) {
		all.checked = count > 0 && count === boxes.length;
		all.indeterminate = count > 0 && count < boxes.length;
		all.toggleAttribute("data-mixed", all.indeterminate);
	}
};

/** Sets each "all" box's dash, which markup can't, once the page loads. */
export const syncCheckboxGroups = (root: ParentNode = document): void => {
	for (const group of root.querySelectorAll(".ui-checkbox-group:has(.ui-checkbox-group-all)"))
		syncAll(group);
};

export const onCheckboxGroupChange = (event: Event): void => {
	const box = event.target;
	if (!(box instanceof HTMLInputElement) || !box.classList.contains("ui-checkbox")) return;
	const group = box.closest(".ui-checkbox-group");
	if (!group) return;
	if (box.classList.contains("ui-checkbox-group-all")) {
		// Each box's own `change` syncs the "all" box, so read it first.
		const on = box.checked;
		for (const item of group.querySelectorAll<HTMLInputElement>(
			".ui-checkbox-group-items .ui-checkbox:enabled",
		))
			if (item.checked !== on) {
				item.checked = on;
				item.dispatchEvent(new Event("input", { bubbles: true }));
				item.dispatchEvent(new Event("change", { bubbles: true }));
			}
	}
	syncAll(group);
};
