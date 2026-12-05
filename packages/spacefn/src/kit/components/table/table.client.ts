/**
 * Keeps a table's selection boxes in step on a Datastar page: the header's
 * box checks every row or none, shows a dash while only some are, and the
 * bulk bar counts them and hides while none are, and a picked row is marked. A Page keeps its selection
 * in its Model instead.
 */

const scopeOf = (box: Element) => box.closest(".ui-table-block") ?? box.closest(".ui-table");

/** Updates the header's box and the bulk bar from the rows' boxes. */
export const syncTableSelection = (scope: Element): void => {
	const rows = [...scope.querySelectorAll<HTMLInputElement>(".ui-table-select")];
	const checked = rows.filter((row) => row.checked).length;
	for (const row of rows) row.closest("tr")?.setAttribute("aria-selected", String(row.checked));
	for (const all of scope.querySelectorAll<HTMLInputElement>(".ui-table-select-all")) {
		all.checked = rows.length > 0 && checked === rows.length;
		all.indeterminate = checked > 0 && checked < rows.length;
	}
	for (const bar of scope.querySelectorAll<HTMLElement>(".ui-table-bulk")) {
		bar.hidden = checked === 0;
		const count = bar.querySelector(".ui-table-bulk-count");
		if (count) count.textContent = `${checked} selected`;
	}
};

/** A selection box changed: the header's checks or clears every row. */
export const onTableSelect = (event: Event): void => {
	const box = event.target;
	if (!(box instanceof HTMLInputElement)) return;
	const all = box.classList.contains("ui-table-select-all");
	if (!all && !box.classList.contains("ui-table-select")) return;
	const scope = scopeOf(box);
	if (!scope) return;
	if (all) {
		// Each row's own `change` syncs the header's box, so read it first.
		const on = box.checked;
		for (const row of scope.querySelectorAll<HTMLInputElement>(".ui-table-select"))
			if (row.checked !== on && !row.disabled) {
				row.checked = on;
				row.dispatchEvent(new Event("input", { bubbles: true }));
				row.dispatchEvent(new Event("change", { bubbles: true }));
			}
	}
	syncTableSelection(scope);
};
