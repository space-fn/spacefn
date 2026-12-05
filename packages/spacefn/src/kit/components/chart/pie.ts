import { el, type Node } from "../../core/node.ts";
import { kitLocale, kitText } from "../../lang.ts";
import { chartFrame, polar, seriesColor } from "./frame.ts";

export interface PieSlice {
	readonly name: string;
	readonly value: number;
}

export interface PieChartOptions {
	/** What the chart shows, for screen readers and its caption. */
	readonly label: string;
	/** The slices, coloured `--chart-1` to `--chart-5` in turn. */
	readonly slices: ReadonlyArray<PieSlice>;
	/** Cuts out the middle, for the total or `center`. */
	readonly donut?: boolean;
	/** A donut's middle text; the formatted total by default. */
	readonly center?: string;
	/** How a value reads, such as `(n) => "$" + n`. */
	readonly format?: (value: number) => string;
}

const SIZE = 240;
const C = SIZE / 2;
const R = 110;
const HOLE = 68;
const FULL = Math.PI * 2 - 0.0001;

/** Each slice's start and end angle, in radians from the top, clockwise. */
export const pieAngles = (
	values: ReadonlyArray<number>,
): ReadonlyArray<readonly [number, number]> => {
	const total = values.reduce((sum, v) => sum + Math.max(0, v), 0);
	let at = 0;
	return values.map((v) => {
		const start = at;
		at += total > 0 ? (Math.max(0, v) / total) * Math.PI * 2 : 0;
		return [start, Math.min(at, start + FULL)] as const;
	});
};

const slicePath = (a0: number, a1: number, hole: number) => {
	const large = a1 - a0 > Math.PI ? 1 : 0;
	const outer = `M${polar(C, C, R, a0)}A${R},${R} 0 ${large} 1 ${polar(C, C, R, a1)}`;
	return hole === 0
		? `M${C},${C}L${polar(C, C, R, a0)}A${R},${R} 0 ${large} 1 ${polar(C, C, R, a1)}Z`
		: `${outer}L${polar(C, C, hole, a1)}A${hole},${hole} 0 ${large} 0 ${polar(C, C, hole, a0)}Z`;
};

/**
 * A pie or donut chart of parts of a whole. Hovering a slice shows its value
 * and share in a tooltip; a donut shows the total in its middle.
 */
export const pieChartNode = (o: PieChartOptions): Node => {
	const format = o.format ?? ((n: number) => n.toLocaleString(kitLocale("en")));
	const total = o.slices.reduce((sum, s) => sum + Math.max(0, s.value), 0);
	const share = (v: number) => `${total > 0 ? Math.round((Math.max(0, v) / total) * 100) : 0}%`;
	const hole = o.donut === true ? HOLE : 0;
	const angles = pieAngles(o.slices.map((s) => s.value));

	return chartFrame({
		type: o.donut === true ? "donut" : "pie",
		label: o.label,
		svg: el(
			"svg",
			{ class: "ui-chart-svg", viewBox: `0 0 ${SIZE} ${SIZE}`, role: "img", "aria-label": o.label },
			el("circle", { class: "ui-chart-track", cx: C, cy: C, r: R }),
			o.slices.map((s, i) => {
				const [a0, a1] = angles[i]!;
				return (
					a1 > a0 &&
					el("path", {
						class: "ui-chart-series ui-chart-slice",
						"data-series": seriesColor(i),
						"data-index": i,
						d: slicePath(a0, a1, hole),
					})
				);
			}),
			hole > 0 && el("circle", { class: "ui-chart-hole", cx: C, cy: C, r: hole }),
			hole > 0 &&
				el(
					"text",
					{
						class: "ui-chart-center",
						x: C,
						y: C,
						"text-anchor": "middle",
						"dominant-baseline": "central",
					},
					o.center ?? format(total),
				),
		),
		legend: o.slices.map((s, i) => ({ name: s.name, series: seriesColor(i) })),
		head: [kitText("chart.value"), kitText("chart.share")],
		rows: o.slices.map((s, i) => ({
			name: s.name,
			cells: [{ text: format(s.value), series: seriesColor(i) }, { text: share(s.value) }],
		})),
	});
};
