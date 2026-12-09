import { Effect } from "effect";

import { frame } from "../../frame.ts";
import { FontSize, LINE_HEIGHT, TextMeasure } from "../../measure.ts";
import { el, num, polygon, textBlock } from "../../svg.ts";
import { hue, legend, ticks } from "../chart.ts";
import type { DrawContext } from "../types.ts";
import type { Radar } from "./parse.ts";

const R = 150;
const LABEL_GAP = 12;
const GAP = 32;

export const draw = Effect.fn("radar.draw")(function* (radar: Radar, _ctx: DrawContext) {
	const measure = yield* TextMeasure;
	const n = radar.axes.length;
	const all = radar.curves.flatMap((c) => c.values);
	const top = radar.max ?? ticks(radar.min, Math.max(...all), radar.ticks).at(-1) ?? radar.min;
	const span = top > radar.min ? top - radar.min : 1;
	const angle = (k: number) => (2 * Math.PI * k) / n;
	// The centre sits far enough in for the widest axis label on either side.
	const widths = radar.axes.map((a) => measure.width(a.label, FontSize.label));
	const padX = Math.max(0, ...widths) + LABEL_GAP;
	const padY = FontSize.label * LINE_HEIGHT + LABEL_GAP;
	const c = { x: padX + R, y: padY + R };
	const at = (k: number, r: number) => ({
		x: c.x + r * Math.sin(angle(k)),
		y: c.y - r * Math.cos(angle(k)),
	});
	const radius = (v: number) => ((Math.min(Math.max(v, radar.min), top) - radar.min) / span) * R;
	const rings = Array.from({ length: radar.ticks }, (_, i) => (R * (i + 1)) / radar.ticks).map(
		(r) =>
			radar.graticule === "circle" || n < 3
				? el("circle", { class: "diagram-radar-graticule", cx: num(c.x), cy: num(c.y), r: num(r) })
				: el("path", {
						class: "diagram-radar-graticule",
						d: polygon(radar.axes.map((_, k) => at(k, r))),
					}),
	);
	const spokes = radar.axes.map((a, k) => {
		const end = at(k, R);
		const out = at(k, R + LABEL_GAP);
		const s = Math.sin(angle(k));
		const anchor = Math.abs(s) < 0.01 ? "middle" : s > 0 ? "start" : "end";
		const cos = Math.cos(angle(k));
		const dy = Math.abs(cos) > 0.99 ? (-Math.sign(cos) * (FontSize.label * LINE_HEIGHT)) / 2 : 0;
		return (
			el("line", {
				class: "diagram-radar-axis",
				x1: num(c.x),
				y1: num(c.y),
				x2: num(end.x),
				y2: num(end.y),
			}) +
			textBlock(
				a.label,
				{ x: out.x, y: out.y + dy },
				FontSize.label,
				"diagram-radar-axis-label",
				anchor,
			)
		);
	});
	const curves = radar.curves.map((curve, i) =>
		el("path", {
			class: `diagram-radar-curve ${hue(i)}`,
			d: polygon(curve.values.map((v, k) => at(k, radius(v)))),
		}),
	);
	const size = { width: 2 * (padX + R), height: 2 * (padY + R) };
	const key = radar.showLegend
		? legend(
				measure,
				radar.curves.map((curve, i) => ({ text: curve.label, hue: i })),
				size.width + GAP,
				padY,
			)
		: undefined;
	return frame({
		type: "radar",
		title: radar.title,
		width: size.width + (key ? GAP + key.width : 0),
		height: Math.max(size.height, key ? padY + key.height : 0),
		body:
			el("g", { class: "diagram-radar-grid" }, ...rings, ...spokes) +
			el("g", { class: "diagram-radar-curves" }, ...curves) +
			(key?.svg ?? ""),
	});
});
