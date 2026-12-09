import { Effect } from "effect";

import { frame } from "../../frame.ts";
import { FontSize, LINE_HEIGHT, measureLines, TextMeasure } from "../../measure.ts";
import { el, polygon, textBlock } from "../../svg.ts";
import type { DrawContext } from "../types.ts";
import type { Gantt, Task } from "./parse.ts";
import { autoInterval, format, ticks } from "./time.ts";

const ROW = 28;
const BAR = 18;
const PAD = 10;
const MIN_CHART = 480;
const TICK_GAP = 16;

const status = (t: Task) =>
	[t.done && "done", t.active && "active", t.crit && "crit"]
		.filter(Boolean)
		.map((s) => ` diagram-gantt-${s}`)
		.join("");

export const draw = Effect.fn("gantt.draw")(function* (g: Gantt, _ctx: DrawContext) {
	const measure = yield* TextMeasure;
	const tasks = g.sections.flatMap((s) => s.tasks);
	if (!tasks.length) return frame({ type: "gantt", title: g.title, width: 0, height: 0, body: "" });
	const from = Math.min(...tasks.map((t) => t.start));
	const to = Math.max(...tasks.map((t) => t.end), from + 1);

	// Task and section names sit in their own column, so a name never runs into a bar.
	const labelW =
		Math.max(
			0,
			...tasks.map((t) => measureLines(measure, t.label, FontSize.small).width),
			...g.sections.map((s) => measureLines(measure, s.label, FontSize.small, true).width),
		) +
		2 * PAD;

	const interval = g.tickInterval ?? autoInterval(from, to);
	const times = ticks(from, to, interval);
	const tickW = Math.max(
		...times.map((t) => measure.width(format(g.axisFormat, t), FontSize.small)),
	);
	const start = Math.min(from, times[0]!);
	// Wide enough that tick labels never touch.
	const per = times.length > 1 ? times[1]! - times[0]! : to - start;
	const chartW = Math.max(MIN_CHART, ((to - start) / per) * (tickW + TICK_GAP));
	const scale = chartW / (to - start);
	const xOf = (ms: number) => labelW + (ms - start) * scale;

	const rows: string[] = [];
	let y = 0;
	g.sections.forEach((s, si) => {
		const colour = `diagram-gantt-section-${(si % 5) + 1}`;
		const rowsH = (s.label ? ROW : 0) + s.tasks.length * ROW;
		const parts: string[] = [
			el("rect", { class: "diagram-gantt-band", x: 0, y, width: labelW + chartW, height: rowsH }),
		];
		if (s.label) {
			parts.push(
				textBlock(
					s.label,
					{ x: PAD, y: y + ROW / 2 },
					FontSize.small,
					"diagram-gantt-section-text",
					"start",
				),
			);
			y += ROW;
		}
		for (const t of s.tasks) {
			const cy = y + ROW / 2;
			parts.push(
				textBlock(t.label, { x: PAD, y: cy }, FontSize.small, "diagram-gantt-task-text", "start"),
			);
			if (t.milestone) {
				const cx = xOf((t.start + t.end) / 2);
				const r = BAR / 2;
				parts.push(
					el("path", {
						class: `diagram-gantt-milestone${status(t)}`,
						d: polygon([
							{ x: cx, y: cy - r },
							{ x: cx + r, y: cy },
							{ x: cx, y: cy + r },
							{ x: cx - r, y: cy },
						]),
					}),
				);
			} else {
				parts.push(
					el("rect", {
						class: `diagram-gantt-bar${status(t)}`,
						x: xOf(t.start),
						y: cy - BAR / 2,
						width: Math.max(xOf(t.end) - xOf(t.start), 2),
						height: BAR,
					}),
				);
			}
			y += ROW;
		}
		rows.push(el("g", { class: `diagram-gantt-section ${colour}` }, ...parts));
	});

	const lh = FontSize.small * LINE_HEIGHT;
	const grid = times
		.filter((t) => t >= start)
		.map((t) =>
			el(
				"g",
				{ class: "diagram-gantt-tick" },
				el("path", { class: "diagram-gantt-grid", d: `M${xOf(t)} 0V${y}` }),
				textBlock(
					format(g.axisFormat, t),
					{ x: xOf(t), y: y + 6 + lh / 2 },
					FontSize.small,
					"diagram-gantt-tick-text",
				),
			),
		);
	const divider = el("path", { class: "diagram-gantt-divider", d: `M${labelW} 0V${y}` });

	// Half a tick label can hang past either end of the chart.
	const overhang = tickW / 2;
	return frame({
		type: "gantt",
		title: g.title,
		width: labelW + chartW + overhang,
		height: y + 6 + lh,
		body: el("g", {}, ...rows, divider, ...grid),
	});
});
