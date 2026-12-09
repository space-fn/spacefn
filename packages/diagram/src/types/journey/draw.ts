import { Effect } from "effect";

import { frame, markers } from "../../frame.ts";
import { FontSize, LINE_HEIGHT, measureLines, TextMeasure } from "../../measure.ts";
import { el, textBlock } from "../../svg.ts";
import { wrap } from "../timeline/wrap.ts";
import type { DrawContext } from "../types.ts";
import type { Journey } from "./parse.ts";

const TASK_W = 140;
const PAD = 10;
const GAP = 10;
const DOT = 5;
const LEVEL = 22;
const FACE = 13;

const mood = (score: number) => (score >= 4 ? "happy" : score === 3 ? "neutral" : "sad");

const face = (cx: number, cy: number, score: number) => {
	const m = mood(score);
	const mouth =
		m === "happy"
			? `M${cx - 6} ${cy + 3}Q${cx} ${cy + 9} ${cx + 6} ${cy + 3}`
			: m === "sad"
				? `M${cx - 6} ${cy + 7}Q${cx} ${cy + 1} ${cx + 6} ${cy + 7}`
				: `M${cx - 6} ${cy + 5}H${cx + 6}`;
	return el(
		"g",
		{ class: `diagram-journey-face diagram-journey-face-${m}` },
		el("circle", { class: "diagram-journey-face-head", cx, cy, r: FACE }),
		el("circle", { class: "diagram-journey-face-eye", cx: cx - 4.5, cy: cy - 3, r: 1.6 }),
		el("circle", { class: "diagram-journey-face-eye", cx: cx + 4.5, cy: cy - 3, r: 1.6 }),
		el("path", { class: "diagram-journey-face-mouth", d: mouth }),
	);
};

export const draw = Effect.fn("journey.draw")(function* (j: Journey, ctx: DrawContext) {
	const measure = yield* TextMeasure;
	const lh = FontSize.small * LINE_HEIGHT;
	const actorClass = new Map(j.actors.map((a, i) => [a, `diagram-journey-actor-${(i % 5) + 1}`]));

	// Legend of actors on the left.
	const legendW = j.actors.length
		? Math.max(...j.actors.map((a) => measure.width(a, FontSize.small))) + 2 * DOT + 24
		: 0;
	const legend = j.actors.map((a, i) =>
		el(
			"g",
			{ class: "diagram-journey-legend" },
			el("circle", {
				class: `diagram-journey-actor ${actorClass.get(a)}`,
				cx: DOT,
				cy: i * lh * 1.3 + lh / 2,
				r: DOT,
			}),
			textBlock(
				a,
				{ x: 2 * DOT + 6, y: i * lh * 1.3 + lh / 2 },
				FontSize.small,
				"diagram-journey-legend-text",
				"start",
			),
		),
	);

	const tasks = j.sections.flatMap((s, si) =>
		s.tasks.map((t) => ({
			task: t,
			section: si,
			text: wrap(measure, t.label, TASK_W - 2 * PAD, FontSize.small),
		})),
	);
	const width = (text: string) =>
		Math.max(TASK_W, measureLines(measure, text, FontSize.small).width + 2 * PAD);
	const xs: number[] = [];
	let x = legendW;
	for (const t of tasks) {
		xs.push(x);
		x += width(t.text) + GAP;
	}
	const right = tasks.length ? x - GAP : legendW;

	const sectionTexts = j.sections.map((s, si) => {
		const members = tasks.flatMap((t, i) => (t.section === si ? [i] : []));
		const span = members.length
			? xs[members.at(-1)!]! + width(tasks[members.at(-1)!]!.text) - xs[members[0]!]!
			: TASK_W;
		return wrap(measure, s.label, span - 2 * PAD, FontSize.small, true);
	});
	const sectionH = j.sections.some((s) => s.label)
		? Math.max(...sectionTexts.map((t) => measureLines(measure, t, FontSize.small, true).height)) +
			2 * PAD
		: 0;
	const taskTop = sectionH ? sectionH + GAP : 0;
	const taskH =
		Math.max(lh, ...tasks.map((t) => measureLines(measure, t.text, FontSize.small).height)) +
		2 * PAD +
		(j.actors.length ? 2 * DOT + 6 : 0);
	const scoreTop = taskTop + taskH + 20 + FACE;
	const faceY = (score: number) => scoreTop + (5 - score) * LEVEL;
	const axisY = faceY(1) + FACE + 16;

	const sections = j.sections.map((s, si) => {
		const members = tasks.flatMap((t, i) => (t.section === si ? [i] : []));
		if (!s.label || !members.length) return "";
		const x0 = xs[members[0]!]!;
		const x1 = xs[members.at(-1)!]! + width(tasks[members.at(-1)!]!.text);
		return el(
			"g",
			{ class: `diagram-journey-section diagram-journey-section-${(si % 5) + 1}` },
			el("rect", {
				class: "diagram-journey-section-box",
				x: x0,
				y: 0,
				width: x1 - x0,
				height: sectionH,
			}),
			textBlock(
				sectionTexts[si]!,
				{ x: (x0 + x1) / 2, y: sectionH / 2 },
				FontSize.small,
				"diagram-journey-section-text",
			),
		);
	});

	const taskSvg = tasks.map((t, i) => {
		const x0 = xs[i]!;
		const w = width(t.text);
		const cx = x0 + w / 2;
		const labelH = taskH - (j.actors.length ? 2 * DOT + 6 : 0);
		const dots = t.task.actors.map((a, k) =>
			el("circle", {
				class: `diagram-journey-actor ${actorClass.get(a)}`,
				cx: cx + (k - (t.task.actors.length - 1) / 2) * (2 * DOT + 4),
				cy: taskTop + taskH - PAD - DOT,
				r: DOT,
			}),
		);
		return el(
			"g",
			{ class: `diagram-journey-task diagram-journey-section-${(t.section % 5) + 1}` },
			el("path", {
				class: "diagram-journey-stem",
				d: `M${cx} ${taskTop + taskH}V${faceY(t.task.score) - FACE}`,
			}),
			el("rect", { class: "diagram-journey-task-box", x: x0, y: taskTop, width: w, height: taskH }),
			textBlock(
				t.text,
				{ x: cx, y: taskTop + labelH / 2 + (j.actors.length ? 2 : 0) },
				FontSize.small,
				"diagram-journey-task-text",
			),
			...dots,
			face(cx, faceY(t.task.score), t.task.score),
		);
	});

	const axis = el("path", {
		class: "diagram-edge",
		d: `M${legendW} ${axisY}H${right}`,
		"marker-end": `url(#${ctx.id}-arrow)`,
	});

	return frame({
		type: "journey",
		title: j.title,
		width: right,
		height: axisY + 4,
		defs: markers(ctx.id),
		body: [...legend, ...sections, axis, ...taskSvg].join(""),
	});
});
