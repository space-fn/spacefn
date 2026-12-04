import { el, type Node } from "../../core/node.ts";

export interface ChartSeries {
	readonly name: string;
	readonly values: ReadonlyArray<number>;
}

export interface ChartOptions {
	readonly type: "bar" | "line" | "area";
	/** What the chart shows, for screen readers and its caption. */
	readonly label: string;
	/** One label per point, along the x axis. */
	readonly categories: ReadonlyArray<string>;
	/** Up to five series, coloured `--chart-1` to `--chart-5`. */
	readonly series: ReadonlyArray<ChartSeries>;
	/** How a value reads, such as `(n) => "$" + n`. */
	readonly format?: (value: number) => string;
}

const W = 600;
const H = 240;
const PAD = { top: 12, right: 12, bottom: 28, left: 44 };

/** A round top for the y axis: 1, 2 or 5 times a power of ten. */
export const niceMax = (max: number): number => {
	if (max <= 0) return 1;
	const power = 10 ** Math.floor(Math.log10(max));
	const step = [1, 2, 5, 10].find((n) => n * power >= max)!;
	return step * power;
};

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * A bar, line or area chart, drawn as SVG on the Theme's chart colours, with a
 * legend and the same numbers in a table only screen readers see.
 */
export const chartNode = (o: ChartOptions): Node => {
	const format = o.format ?? ((n: number) => n.toLocaleString("en"));
	const max = niceMax(Math.max(0, ...o.series.flatMap((s) => s.values)));
	const plotW = W - PAD.left - PAD.right;
	const plotH = H - PAD.top - PAD.bottom;
	const band = plotW / Math.max(1, o.categories.length);
	const y = (v: number) => round(PAD.top + plotH - (v / max) * plotH);
	const x = (i: number) => round(PAD.left + band * i + band / 2);
	const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);

	const grid = el(
		"g",
		{ class: "ui-chart-grid" },
		ticks.map((t) =>
			el(
				"g",
				{},
				el("line", { x1: PAD.left, x2: W - PAD.right, y1: y(t), y2: y(t) }),
				el(
					"text",
					{ x: PAD.left - 6, y: y(t), "text-anchor": "end", "dominant-baseline": "middle" },
					format(t),
				),
			),
		),
		o.categories.map((c, i) => el("text", { x: x(i), y: H - 8, "text-anchor": "middle" }, c)),
	);

	const marks =
		o.type === "bar"
			? o.series.map((s, si) => {
					const inner = (band * 0.7) / o.series.length;
					return el(
						"g",
						{ class: "ui-chart-series", "data-series": si + 1 },
						s.values.map((v, i) =>
							el(
								"rect",
								{
									x: round(PAD.left + band * i + band * 0.15 + inner * si),
									y: y(v),
									width: round(Math.max(1, inner - 2)),
									height: round(PAD.top + plotH - y(v)),
									rx: 3,
								},
								el("title", {}, `${s.name}, ${o.categories[i] ?? ""}: ${format(v)}`),
							),
						),
					);
				})
			: o.series.map((s, si) => {
					const points = s.values.map((v, i) => `${x(i)},${y(v)}`);
					const line = `M${points.join("L")}`;
					return el(
						"g",
						{ class: "ui-chart-series", "data-series": si + 1 },
						o.type === "area" &&
							el("path", {
								class: "ui-chart-area",
								d: `${line}L${x(s.values.length - 1)},${y(0)}L${x(0)},${y(0)}Z`,
							}),
						el("path", { class: "ui-chart-line", d: line }),
						s.values.map((v, i) =>
							el(
								"circle",
								{ cx: x(i), cy: y(v), r: 3 },
								el("title", {}, `${s.name}, ${o.categories[i] ?? ""}: ${format(v)}`),
							),
						),
					);
				});

	return el(
		"figure",
		{ class: "ui-chart", "data-type": o.type },
		el(
			"svg",
			{ class: "ui-chart-svg", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": o.label },
			grid,
			marks,
		),
		el(
			"figcaption",
			{ class: "ui-chart-legend" },
			o.series.map((s, si) => el("span", { class: "ui-chart-key", "data-series": si + 1 }, s.name)),
		),
		el(
			"table",
			{ class: "ui-sr-only" },
			el("caption", {}, o.label),
			el(
				"thead",
				{},
				el(
					"tr",
					{},
					el("th", {}, ""),
					o.series.map((s) => el("th", { scope: "col" }, s.name)),
				),
			),
			el(
				"tbody",
				{},
				o.categories.map((c, i) =>
					el(
						"tr",
						{},
						el("th", { scope: "row" }, c),
						o.series.map((s) => el("td", {}, format(s.values[i] ?? 0))),
					),
				),
			),
		),
	);
};
