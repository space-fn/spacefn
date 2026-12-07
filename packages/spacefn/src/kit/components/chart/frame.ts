import { el, type Node } from "../../core/node.ts";

/** The chart colour of the `i`th series or slice: `--chart-1` to `--chart-5`, then round again. */
export const seriesColor = (i: number): number => (i % 5) + 1;

/** Rounds to two decimals, so the markup stays short. */
export const round = (n: number): number => Math.round(n * 100) / 100;

/** The point at angle `a` (radians, 0 at the top, clockwise) on a circle. */
export const polar = (cx: number, cy: number, r: number, a: number): string =>
	`${round(cx + r * Math.sin(a))},${round(cy - r * Math.cos(a))}`;

/** A table cell: its text, its colour and the legend key that hides it. */
export interface FrameCell {
	readonly text: string;
	readonly series?: number;
	readonly key?: number;
}

export interface FrameOptions {
	readonly type: string;
	readonly label: string;
	readonly svg: Node;
	/** The legend: each name with its colour; `key` makes it a button that hides that series. */
	readonly legend: ReadonlyArray<{
		readonly name: string;
		readonly series: number;
		readonly key?: number;
	}>;
	/** The table's column heads, after the row heads' column. */
	readonly head: ReadonlyArray<string>;
	/** One row per mark the tooltip shows, in `data-index` order. */
	readonly rows: ReadonlyArray<{ readonly name: string; readonly cells: ReadonlyArray<FrameCell> }>;
}

/**
 * What every chart shares around its SVG: the legend, the hover tooltip the
 * Kit's script fills, and the numbers in a table only screen readers see. The
 * tooltip reads the table's row for the mark under the pointer.
 */
export const chartFrame = (o: FrameOptions): Node =>
	el(
		"figure",
		{ class: "ui-chart", "data-type": o.type },
		o.svg,
		el(
			"figcaption",
			{ class: "ui-chart-legend" },
			o.legend.map((k) =>
				k.key === undefined
					? el("span", { class: "ui-chart-key", "data-series": k.series }, k.name)
					: el(
							"button",
							{
								type: "button",
								class: "ui-chart-key",
								"data-series": k.series,
								"data-key": k.key,
								"aria-pressed": "true",
							},
							k.name,
						),
			),
		),
		el("div", { class: "ui-chart-tooltip", "aria-hidden": "true", hidden: true }),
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
					o.head.map((name) => el("th", { scope: "col" }, name)),
				),
			),
			el(
				"tbody",
				{},
				o.rows.map((row) =>
					el(
						"tr",
						{},
						el("th", { scope: "row" }, row.name),
						row.cells.map((cell) =>
							el("td", { "data-series": cell.series, "data-key": cell.key }, cell.text),
						),
					),
				),
			),
		),
	);
