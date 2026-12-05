/**
 * Draws a long list a window at a time: only the rows in view, placed in one box
 * as tall as all of them, so a list of thousands opens as fast as one of ten.
 * The select's and the combobox's lists use it.
 */

/** Rows from which a list draws only those in view; under it, every row is drawn. */
export const virtualFrom = 150;
/** Rows drawn beyond each edge of the view, so a fast scroll shows no gap. */
const overscan = 8;

/** Where `list` starts inside `scroller`: the list itself, or a box it scrolls in. */
const offsetIn = (list: HTMLElement, scroller: HTMLElement) =>
	list === scroller
		? 0
		: list.getBoundingClientRect().top -
			scroller.getBoundingClientRect().top -
			scroller.clientTop +
			scroller.scrollTop;

/** Measures one row, drawn alone in `list`. */
export const measureRow = (list: HTMLElement, probe: HTMLElement): number => {
	list.replaceChildren(probe);
	return probe.offsetHeight || 32;
};

/** Draws the rows of `count`, each `height` high, that `scroller` shows. */
export const drawWindow = (
	list: HTMLElement,
	scroller: HTMLElement,
	count: number,
	height: number,
	row: (i: number) => HTMLElement,
): void => {
	const top = scroller.scrollTop - offsetIn(list, scroller);
	const first = Math.max(0, Math.floor(top / height) - overscan);
	const last = Math.min(count, Math.ceil((top + scroller.clientHeight) / height) + overscan);
	// The tall box stays in place: replacing it would let WebKit reset the scroll.
	let space = list.firstElementChild as HTMLElement | null;
	if (!space?.classList.contains("ui-menu-window")) {
		space = document.createElement("div");
		space.className = "ui-menu-window";
		list.replaceChildren(space);
	}
	space.style.blockSize = `${count * height}px`;
	const rows: HTMLElement[] = [];
	for (let i = first; i < last; i++) {
		const item = row(i);
		item.style.insetBlockStart = `${i * height}px`;
		item.style.blockSize = `${height}px`;
		rows.push(item);
	}
	space.replaceChildren(...rows);
};

/** Scrolls `scroller` just enough to show row `i`. */
export const revealRow = (
	list: HTMLElement,
	scroller: HTMLElement,
	i: number,
	height: number,
): void => {
	const top = offsetIn(list, scroller) + i * height;
	if (top < scroller.scrollTop) scroller.scrollTop = top;
	else if (top + height > scroller.scrollTop + scroller.clientHeight)
		scroller.scrollTop = top + height - scroller.clientHeight;
};
