import { Effect } from "effect";

import { frame } from "../../frame.ts";
import { FontSize, LINE_HEIGHT } from "../../measure.ts";
import { el, textBlock } from "../../svg.ts";
import type { DrawContext } from "../types.ts";
import type { Quadrant } from "./parse.ts";

const S = 420;
const AXIS = FontSize.label * LINE_HEIGHT + 8;

// Quadrant 1 is top right, then counter-clockwise; each gets one hue.
const CELLS = [
	{ x: S / 2, y: 0 },
	{ x: 0, y: 0 },
	{ x: 0, y: S / 2 },
	{ x: S / 2, y: S / 2 },
];

/** Quadrant labels are fixed in place, so this draws without measuring text. */
export const draw = (chart: Quadrant, _ctx: DrawContext) => {
	const cells = CELLS.map((c, i) =>
		el(
			"g",
			{ class: "diagram-quadrant-cell" },
			el("rect", {
				class: `diagram-quadrant-box diagram-quadrant-${i + 1}`,
				x: c.x,
				y: c.y,
				width: S / 2,
				height: S / 2,
			}),
			chart.quadrants[i]
				? textBlock(
						chart.quadrants[i],
						{ x: c.x + S / 4, y: c.y + 20 },
						FontSize.label,
						"diagram-quadrant-label",
					)
				: "",
		),
	);
	// One label centres on its axis; two split it into halves.
	const along = (axis: Quadrant["x"]) =>
		axis.high
			? [
					{ text: axis.low, at: S / 4 },
					{ text: axis.high, at: (3 * S) / 4 },
				]
			: [{ text: axis.low, at: S / 2 }];
	const xLabels = along(chart.x).map((a) =>
		textBlock(a.text, { x: a.at, y: S + AXIS / 2 }, FontSize.label, "diagram-axis-label"),
	);
	const yLabels = along(chart.y).map((a) =>
		el(
			"g",
			{ transform: `translate(${-AXIS / 2} ${S - a.at}) rotate(-90)` },
			textBlock(a.text, { x: 0, y: 0 }, FontSize.label, "diagram-axis-label"),
		),
	);
	const points = chart.points.map((p) => {
		const x = p.x * S;
		const y = (1 - p.y) * S;
		return el(
			"g",
			{ class: "diagram-quadrant-point" },
			el("circle", { class: "diagram-quadrant-dot", cx: x, cy: y, r: 5 }),
			textBlock(p.label, { x, y: y + 16 }, FontSize.small, "diagram-quadrant-point-label"),
		);
	});
	return Effect.succeed(
		frame({
			type: "quadrant",
			title: chart.title,
			width: S + AXIS,
			height: S + AXIS,
			body: el(
				"g",
				{ transform: `translate(${AXIS} 0)` },
				...cells,
				el("path", { class: "diagram-quadrant-divider", d: `M${S / 2} 0V${S}M0 ${S / 2}H${S}` }),
				...xLabels,
				...yLabels,
				...points,
			),
		}),
	);
};
