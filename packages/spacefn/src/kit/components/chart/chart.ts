import { el, type Node } from "../../core/node.ts";
import { kitLocale } from "../../lang.ts";
import { chartFrame, round, seriesColor } from "./frame.ts";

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
	/** Bars only: stacks the series on each other; otherwise they stand side by side. */
	readonly stacked?: boolean;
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

/** Each category's sum of the series, the height a stacked bar reaches. */
export const stackTotals = (
	categories: ReadonlyArray<string>,
	series: ReadonlyArray<ChartSeries>,
): ReadonlyArray<number> =>
	categories.map((_, i) => series.reduce((sum, s) => sum + Math.max(0, s.values[i] ?? 0), 0));

/**
 * A bar, line or area chart, drawn as SVG on the Theme's chart colours. Bars
 * of several series stand side by side, or on each other when `stacked`. The
 * legend hides a series when pressed, unless the bars are stacked, and hovering
 * a category shows its values in a tooltip.
 */
export const chartNode = (o: ChartOptions): Node => {
	const format = o.format ?? ((n: number) => n.toLocaleString(kitLocale("en")));
	const stacked = o.type === "bar" && o.stacked === true;
	const max = niceMax(
		stacked
			? Math.max(0, ...stackTotals(o.categories, o.series))
			: Math.max(0, ...o.series.flatMap((s) => s.values)),
	);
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

	const hits = el(
		"g",
		{ class: "ui-chart-hits" },
		o.categories.map((_, i) =>
			el("rect", {
				class: "ui-chart-hit",
				"data-index": i,
				x: round(PAD.left + band * i),
				y: PAD.top,
				width: round(band),
				height: plotH,
			}),
		),
	);

	const group = (si: number, ...children: ReadonlyArray<Node | false | ReadonlyArray<Node>>) =>
		el(
			"g",
			{
				class: "ui-chart-series",
				"data-series": seriesColor(si),
				"data-key": stacked ? undefined : si + 1,
			},
			...children,
		);

	const bars = (s: ChartSeries, si: number) => {
		const inner = (band * 0.7) / o.series.length;
		return group(
			si,
			s.values.map((v, i) => {
				if (!stacked)
					return el("rect", {
						x: round(PAD.left + band * i + band * 0.15 + inner * si),
						y: y(v),
						width: round(Math.max(1, inner - 2)),
						height: round(PAD.top + plotH - y(v)),
						rx: 3,
					});
				const base = o.series
					.slice(0, si)
					.reduce((sum, below) => sum + Math.max(0, below.values[i] ?? 0), 0);
				const top = base + Math.max(0, v);
				return el("rect", {
					x: round(PAD.left + band * i + band * 0.2),
					y: y(top),
					width: round(Math.max(1, band * 0.6)),
					height: round(y(base) - y(top)),
				});
			}),
		);
	};

	const lines = (s: ChartSeries, si: number) => {
		const points = s.values.map((v, i) => `${x(i)},${y(v)}`);
		const line = `M${points.join("L")}`;
		return group(
			si,
			o.type === "area" &&
				el("path", {
					class: "ui-chart-area",
					d: `${line}L${x(s.values.length - 1)},${y(0)}L${x(0)},${y(0)}Z`,
				}),
			el("path", { class: "ui-chart-line", d: line }),
			s.values.map((v, i) => el("circle", { cx: x(i), cy: y(v), r: 3 })),
		);
	};

	return chartFrame({
		type: o.type,
		label: o.label,
		svg: el(
			"svg",
			{
				class: "ui-chart-svg",
				viewBox: `0 0 ${W} ${H}`,
				role: "img",
				"aria-label": o.label,
			},
			grid,
			hits,
			o.series.map(o.type === "bar" ? bars : lines),
		),
		legend: o.series.map((s, si) =>
			stacked
				? { name: s.name, series: seriesColor(si) }
				: { name: s.name, series: seriesColor(si), key: si + 1 },
		),
		head: o.series.map((s) => s.name),
		rows: o.categories.map((c, i) => ({
			name: c,
			cells: o.series.map((s, si) =>
				stacked
					? { text: format(s.values[i] ?? 0), series: seriesColor(si) }
					: { text: format(s.values[i] ?? 0), series: seriesColor(si), key: si + 1 },
			),
		})),
	});
};
