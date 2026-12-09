import { Effect } from "effect";

import { frame } from "../../frame.ts";
import { FontSize, LINE_HEIGHT, TextMeasure } from "../../measure.ts";
import { el, num, textBlock } from "../../svg.ts";
import { format, hue, legend, ticks } from "../chart.ts";
import type { DrawContext } from "../types.ts";
import type { XyChart } from "./parse.ts";

const ROW = FontSize.label * LINE_HEIGHT;
const GAP = 8;

/** The value axis's range and ticks: as given, or rounded out to fit the data and zero. */
const scale = (chart: XyChart) => {
	const values = chart.series.flatMap((s) => s.values);
	if (chart.min !== undefined && chart.max !== undefined)
		return { lo: chart.min, hi: chart.max, ticks: ticks(chart.min, chart.max) };
	let lo = Math.min(0, ...values);
	let hi = Math.max(0, ...values);
	if (hi === lo) hi = lo + 1;
	const t = ticks(lo, hi);
	const step = t.length > 1 ? t[1]! - t[0]! : hi - lo;
	lo = Math.floor(lo / step + 1e-9) * step;
	hi = Math.ceil(hi / step - 1e-9) * step;
	return { lo, hi, ticks: ticks(lo, hi) };
};

export const draw = Effect.fn("xychart.draw")(function* (chart: XyChart, _ctx: DrawContext) {
	const measure = yield* TextMeasure;
	const n = chart.categories.length;
	const { lo, hi, ticks: marks } = scale(chart);
	const tickLabels = marks.map(format);
	const tickWidth = Math.max(...tickLabels.map((t) => measure.width(t, FontSize.small)));
	const catWidth = Math.max(0, ...chart.categories.map((c) => measure.width(c, FontSize.small)));
	const h = chart.horizontal;

	// Lengths of the category and value axes.
	const catLength = h ? Math.max(200, n * 36) : Math.max(420, n * 44);
	const valLength = h ? 440 : 280;
	const band = catLength / n;
	// Category labels that don't fit their band are slanted.
	const slant = !h && catWidth > band - 6;

	const catTitle = chart.xTitle ? ROW + GAP : 0;
	const valTitle = chart.yTitle ? ROW + GAP : 0;
	const left = h ? catTitle + catWidth + GAP : valTitle + tickWidth + GAP;
	const bottom = h
		? ROW + GAP + valTitle
		: (slant ? catWidth * Math.SQRT1_2 + ROW / 2 : ROW) + GAP + catTitle;
	const plotW = h ? valLength : catLength;
	const plotH = h ? catLength : valLength;

	const val = (v: number) => ((Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * valLength;
	const at = (cat: number, v: number) =>
		h ? { x: val(v), y: cat } : { x: cat, y: plotH - val(v) };

	const grid = marks.map((m, i) => {
		const p = at(0, m);
		const line = h ? `M${num(p.x)} 0V${plotH}` : `M0 ${num(p.y)}H${plotW}`;
		const text = h
			? textBlock(
					tickLabels[i]!,
					{ x: p.x, y: plotH + GAP + ROW / 2 },
					FontSize.small,
					"diagram-xy-tick",
				)
			: textBlock(tickLabels[i]!, { x: -GAP, y: p.y }, FontSize.small, "diagram-xy-tick", "end");
		return el("path", { class: "diagram-xy-grid", d: line }) + text;
	});

	const categories = chart.categories.map((c, i) => {
		const mid = (i + 0.5) * band;
		if (h) return textBlock(c, { x: -GAP, y: mid }, FontSize.small, "diagram-xy-tick", "end");
		if (!slant)
			return textBlock(c, { x: mid, y: plotH + GAP + ROW / 2 }, FontSize.small, "diagram-xy-tick");
		return el(
			"g",
			{ transform: `translate(${num(mid)} ${plotH + GAP}) rotate(-45)` },
			textBlock(c, { x: 0, y: 0 }, FontSize.small, "diagram-xy-tick", "end"),
		);
	});

	const bars = chart.series.filter((s) => s.kind === "bar");
	const group = band * 0.7;
	const barSvg = chart.series.flatMap((s, si) => {
		if (s.kind !== "bar") return [];
		const slot = bars.indexOf(s);
		const size = group / bars.length;
		return s.values.map((v, i) => {
			const start = i * band + (band - group) / 2 + slot * size;
			const a = at(start, Math.max(lo, Math.min(0, hi)));
			const b = at(start + size, v);
			return el("rect", {
				class: `diagram-xy-bar ${hue(si)}`,
				x: Math.min(a.x, b.x),
				y: Math.min(a.y, b.y),
				width: Math.abs(b.x - a.x),
				height: Math.abs(b.y - a.y),
			});
		});
	});

	const lineSvg = chart.series.flatMap((s, si) => {
		if (s.kind !== "line") return [];
		const points = s.values.map((v, i) => at((i + 0.5) * band, v));
		return [
			el("path", {
				class: `diagram-xy-line ${hue(si)}`,
				d: `M${points.map((p) => `${num(p.x)} ${num(p.y)}`).join("L")}`,
			}),
			...points.map((p) =>
				el("circle", { class: `diagram-xy-dot ${hue(si)}`, cx: p.x, cy: p.y, r: 3.5 }),
			),
		];
	});

	// Axis titles: the category axis's along the categories, the value axis's along the values.
	const titles = [
		chart.xTitle
			? h
				? rotated(chart.xTitle, -left + ROW / 2, plotH / 2)
				: textBlock(
						chart.xTitle,
						{ x: plotW / 2, y: plotH + bottom - ROW / 2 },
						FontSize.label,
						"diagram-axis-label",
					)
			: "",
		chart.yTitle
			? h
				? textBlock(
						chart.yTitle,
						{ x: plotW / 2, y: plotH + bottom - ROW / 2 },
						FontSize.label,
						"diagram-axis-label",
					)
				: rotated(chart.yTitle, -left + ROW / 2, plotH / 2)
			: "",
	];

	const named = chart.series.some((s) => s.name);
	const key = named
		? legend(
				measure,
				chart.series.map((s, i) => ({ text: s.name || s.kind, hue: i })),
				left + plotW + 24,
				0,
			)
		: undefined;

	const axis = h ? `M0 0V${plotH}` : `M0 ${plotH}H${plotW}`;
	return frame({
		type: "xychart",
		title: chart.title,
		width: left + plotW + (key ? 24 + key.width : 0) + 4,
		height: Math.max(plotH + bottom, key?.height ?? 0),
		body:
			el(
				"g",
				{ transform: `translate(${num(left)} 0)` },
				...grid,
				...barSvg,
				el("path", { class: "diagram-xy-axis", d: axis }),
				...lineSvg,
				...categories,
				...titles,
			) + (key?.svg ?? ""),
	});
});

const rotated = (text: string, x: number, y: number) =>
	el(
		"g",
		{ transform: `translate(${num(x)} ${num(y)}) rotate(-90)` },
		textBlock(text, { x: 0, y: 0 }, FontSize.label, "diagram-axis-label"),
	);
