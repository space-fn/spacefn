let active: Element | null = null;

const hide = () => {
	if (!active) return;
	active.removeAttribute("data-active");
	active
		.closest(".ui-chart")
		?.querySelector<HTMLElement>(":scope > .ui-chart-tooltip")
		?.setAttribute("hidden", "");
	active = null;
};

const isOff = (chart: Element, key: string | undefined) =>
	key !== undefined &&
	chart.querySelector(`.ui-chart-key[data-key="${key}"]`)?.getAttribute("aria-pressed") === "false";

/** Fills a chart's tooltip from its table's row for the hovered mark. */
const fill = (chart: Element, tip: HTMLElement, index: number) => {
	const row = chart.querySelectorAll("tbody tr")[index];
	const heads = chart.querySelectorAll("thead th");
	if (!row) return false;
	const title = document.createElement("div");
	title.className = "ui-chart-tooltip-title";
	title.textContent = row.querySelector("th")?.textContent ?? "";
	const lines = [...row.querySelectorAll<HTMLElement>("td")].flatMap((cell, j) => {
		if (isOff(chart, cell.dataset.key)) return [];
		const line = document.createElement("div");
		line.className = "ui-chart-tooltip-row";
		if (cell.dataset.series) line.dataset.series = cell.dataset.series;
		const name = document.createElement("span");
		name.textContent = heads[j + 1]?.textContent ?? "";
		const value = document.createElement("span");
		value.className = "ui-chart-tooltip-value";
		value.textContent = cell.textContent;
		line.appendChild(name);
		line.appendChild(value);
		return [line];
	});
	tip.replaceChildren(title, ...lines);
	return true;
};

/**
 * A pointer over a chart: shows the tooltip for the mark under it, beside the
 * pointer, and hides it once the pointer leaves the marks.
 */
export const onChartPointer = (event: PointerEvent): void => {
	const at = (event.type === "pointerout" ? event.relatedTarget : event.target) as Element | null;
	const mark = at?.closest?.(".ui-chart-svg [data-index]") ?? null;
	const chart = mark?.closest(".ui-chart");
	const tip = chart?.querySelector<HTMLElement>(":scope > .ui-chart-tooltip");
	if (!mark || !chart || !tip) return hide();
	if (mark !== active) {
		hide();
		if (!fill(chart, tip, Number(mark.getAttribute("data-index")))) return;
		active = mark;
		mark.setAttribute("data-active", "");
		tip.removeAttribute("hidden");
	}
	if (event.type === "pointerout") return;
	const box = chart.getBoundingClientRect();
	const x = event.clientX - box.left;
	tip.style.left = `${x}px`;
	tip.style.top = `${event.clientY - box.top}px`;
	tip.dataset.side = x > box.width / 2 ? "left" : "right";
};

/** A legend key's click: hides or shows its series, and the key says which. */
export const onChartLegendClick = (event: MouseEvent): void => {
	const key = (event.target as Element | null)?.closest?.<HTMLElement>(".ui-chart-key[data-key]");
	const chart = key?.closest(".ui-chart");
	if (!key || !chart) return;
	const on = key.getAttribute("aria-pressed") === "false";
	key.setAttribute("aria-pressed", String(on));
	for (const mark of chart.querySelectorAll(`.ui-chart-svg [data-key="${key.dataset.key}"]`))
		mark.toggleAttribute("data-off", !on);
	hide();
};
