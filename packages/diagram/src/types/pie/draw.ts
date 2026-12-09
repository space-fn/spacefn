import { Effect } from "effect";

import { frame } from "../../frame.ts";
import { FontSize, TextMeasure } from "../../measure.ts";
import { el, num, textBlock } from "../../svg.ts";
import { format, hue, legend } from "../chart.ts";
import type { DrawContext } from "../types.ts";
import type { Pie } from "./parse.ts";

const R = 120;
const GAP = 32;

const at = (angle: number, r: number) => ({
	x: R + r * Math.sin(angle),
	y: R - r * Math.cos(angle),
});

/** A slice from `a0` to `a1` radians, clockwise from the top. */
const slice = (a0: number, a1: number) => {
	if (a1 - a0 >= 2 * Math.PI - 1e-9)
		return `M${R} 0A${R} ${R} 0 1 1 ${R} ${2 * R}A${R} ${R} 0 1 1 ${R} 0Z`;
	const p0 = at(a0, R);
	const p1 = at(a1, R);
	const large = a1 - a0 > Math.PI ? 1 : 0;
	return `M${R} ${R}L${num(p0.x)} ${num(p0.y)}A${R} ${R} 0 ${large} 1 ${num(p1.x)} ${num(p1.y)}Z`;
};

export const draw = Effect.fn("pie.draw")(function* (pie: Pie, _ctx: DrawContext) {
	const measure = yield* TextMeasure;
	const total = pie.slices.reduce((s, x) => s + x.value, 0);
	let angle = 0;
	const slices = pie.slices.map((s, i) => {
		const share = total > 0 ? s.value / total : 0;
		const a0 = angle;
		const a1 = (angle += share * 2 * Math.PI);
		if (share === 0) return "";
		const mid = at((a0 + a1) / 2, R * 0.66);
		return el(
			"g",
			{ class: "diagram-pie-slice" },
			el("path", { class: `diagram-pie-wedge ${hue(i)}`, d: slice(a0, a1) }),
			// A label only where it fits: about 18° and up.
			share >= 0.05
				? textBlock(`${format(share * 100)}%`, mid, FontSize.small, "diagram-pie-percent")
				: "",
		);
	});
	const key = legend(
		measure,
		pie.slices.map((s, i) => ({
			text: pie.showData ? `${s.label} [${format(s.value)}]` : s.label,
			hue: i,
		})),
		2 * R + GAP,
		0,
	);
	const height = Math.max(2 * R, key.height);
	const offset = (height - key.height) / 2;
	return frame({
		type: "pie",
		title: pie.title,
		width: 2 * R + GAP + key.width,
		height,
		body:
			el("g", { transform: `translate(0 ${num((height - 2 * R) / 2)})` }, ...slices) +
			el("g", { transform: `translate(0 ${num(offset)})` }, key.svg),
	});
});
