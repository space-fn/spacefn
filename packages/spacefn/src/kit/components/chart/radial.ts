import { el, type Node } from "../../core/node.ts";
import { kitLocale, kitText } from "../../lang.ts";
import { niceMax } from "./chart.ts";
import { chartFrame, polar, round, seriesColor } from "./frame.ts";

export interface RadialItem {
	readonly name: string;
	readonly value: number;
	/** This ring's full value; the chart's `max` by default. */
	readonly max?: number;
}

export interface RadialChartOptions {
	/** What the chart shows, for screen readers and its caption. */
	readonly label: string;
	/** One ring per item, outermost first, coloured `--chart-1` to `--chart-5`. */
	readonly items: ReadonlyArray<RadialItem>;
	/** A full ring's value; a round number above the largest value by default. */
	readonly max?: number;
	/** Draws half rings, as a gauge, rather than full ones. */
	readonly gauge?: boolean;
	/** The middle text; a gauge shows its first item's value by default. */
	readonly center?: string;
	/** How a value reads, such as `(n) => n + "%"`. */
	readonly format?: (value: number) => string;
}

const SIZE = 240;
const C = SIZE / 2;
const OUTER = 104;
const WIDTH = 14;
const GAP = 6;

/** How far round its ring an item reaches, from 0 to 1. */
export const radialShare = (value: number, max: number): number =>
	max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;

const arc = (r: number, a0: number, a1: number) =>
	`M${polar(C, C, r, a0)}A${r},${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${polar(C, C, r, a1)}`;

/**
 * Radial bars: one ring per item, filled to its share of `max`; or, with
 * `gauge`, half rings like a dial. The legend hides a ring when pressed, and
 * hovering one shows its value in a tooltip.
 */
export const radialChartNode = (o: RadialChartOptions): Node => {
	const format = o.format ?? ((n: number) => n.toLocaleString(kitLocale("en")));
	const gauge = o.gauge === true;
	const max = o.max ?? niceMax(Math.max(0, ...o.items.map((item) => item.value)));
	const start = gauge ? -Math.PI / 2 : 0;
	const sweep = gauge ? Math.PI : Math.PI * 2 - 0.0001;
	const height = gauge ? C + 8 : SIZE;
	const center = o.center ?? (gauge && o.items[0] ? format(o.items[0].value) : undefined);

	return chartFrame({
		type: gauge ? "gauge" : "radial",
		label: o.label,
		svg: el(
			"svg",
			{
				class: "ui-chart-svg",
				viewBox: `0 0 ${SIZE} ${height}`,
				role: "img",
				"aria-label": o.label,
			},
			o.items.map((item, i) => {
				const r = OUTER - i * (WIDTH + GAP);
				const share = radialShare(item.value, item.max ?? max);
				return (
					r > WIDTH &&
					el(
						"g",
						{
							class: "ui-chart-series ui-chart-ring",
							"data-series": seriesColor(i),
							"data-key": i + 1,
							"data-index": i,
							"stroke-width": WIDTH,
						},
						el("path", { class: "ui-chart-track", d: arc(r, start, start + sweep) }),
						share > 0 &&
							el("path", {
								class: "ui-chart-bar",
								d: arc(r, start, start + round(sweep * share * 1e4) / 1e4),
							}),
					)
				);
			}),
			center !== undefined &&
				el(
					"text",
					{
						class: "ui-chart-center",
						x: C,
						y: gauge ? C - 8 : C,
						"text-anchor": "middle",
						"dominant-baseline": gauge ? "auto" : "central",
					},
					center,
				),
		),
		legend: o.items.map((item, i) => ({ name: item.name, series: seriesColor(i), key: i + 1 })),
		head: [kitText("chart.value"), kitText("chart.of")],
		rows: o.items.map((item, i) => ({
			name: item.name,
			cells: [
				{ text: format(item.value), series: seriesColor(i), key: i + 1 },
				{ text: format(item.max ?? max) },
			],
		})),
	});
};
