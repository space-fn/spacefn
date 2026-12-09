import { Effect } from "effect";

import { frame, markers } from "../../frame.ts";
import { FontSize, measureLines, TextMeasure } from "../../measure.ts";
import { el, textBlock } from "../../svg.ts";
import type { DrawContext } from "../types.ts";
import type { Timeline } from "./parse.ts";
import { wrap } from "./wrap.ts";

const COL_W = 150;
const PAD = 10;
const GAP = 10;
const LINE_GAP = 24;

export const draw = Effect.fn("timeline.draw")(function* (t: Timeline, ctx: DrawContext) {
	const measure = yield* TextMeasure;
	const fit = (text: string, size: FontSize, bold = false) => {
		const wrapped = wrap(measure, text, COL_W - 2 * PAD, size, bold);
		const box = measureLines(measure, wrapped, size, bold);
		return { text: wrapped, width: box.width + 2 * PAD, height: box.height + 2 * PAD };
	};

	const bySection = t.sections.some((s) => s.label);
	const periods = t.sections.flatMap((s, si) =>
		s.periods.map((p) => ({
			section: si,
			label: fit(p.label, FontSize.label, true),
			events: p.events.map((e) => fit(e, FontSize.small)),
		})),
	);
	const colour = (p: (typeof periods)[number], i: number) =>
		`diagram-timeline-colour-${((bySection ? p.section : i) % 5) + 1}`;

	const widths = periods.map((p) =>
		Math.max(COL_W, p.label.width, ...p.events.map((e) => e.width)),
	);
	const xs: number[] = [];
	let x = 0;
	for (const w of widths) {
		xs.push(x);
		x += w + GAP;
	}
	const right = Math.max(x - GAP, 0);

	const sectionFits = t.sections.map((s, si) => {
		const members = periods.flatMap((p, i) => (p.section === si ? [i] : []));
		const x0 = members.length ? xs[members[0]!]! : 0;
		const x1 = members.length ? xs[members.at(-1)!]! + widths[members.at(-1)!]! : 0;
		const wrapped = wrap(measure, s.label, x1 - x0 - 2 * PAD, FontSize.small, true);
		return {
			x0,
			x1,
			text: wrapped,
			height: measureLines(measure, wrapped, FontSize.small, true).height,
		};
	});
	const sectionH = bySection ? Math.max(...sectionFits.map((s) => s.height)) + 2 * PAD : 0;
	const periodTop = sectionH ? sectionH + GAP : 0;
	const periodH = Math.max(0, ...periods.map((p) => p.label.height));
	const lineY = periodTop + periodH + LINE_GAP;

	const sections = t.sections.map((s, si) => {
		const f = sectionFits[si]!;
		if (!s.label || f.x1 === f.x0) return "";
		return el(
			"g",
			{ class: `diagram-timeline-section diagram-timeline-colour-${(si % 5) + 1}` },
			el("rect", {
				class: "diagram-timeline-section-box",
				x: f.x0,
				y: 0,
				width: f.x1 - f.x0,
				height: sectionH,
			}),
			textBlock(
				f.text,
				{ x: (f.x0 + f.x1) / 2, y: sectionH / 2 },
				FontSize.small,
				"diagram-timeline-section-text",
			),
		);
	});

	let bottom = lineY;
	const columns = periods.map((p, i) => {
		const x0 = xs[i]!;
		const w = widths[i]!;
		const cx = x0 + w / 2;
		let y = lineY + LINE_GAP;
		const events = p.events.map((e) => {
			const box = el(
				"g",
				{ class: "diagram-timeline-event" },
				el("rect", { class: "diagram-timeline-event-box", x: x0, y, width: w, height: e.height }),
				textBlock(
					e.text,
					{ x: cx, y: y + e.height / 2 },
					FontSize.small,
					"diagram-timeline-event-text",
				),
			);
			y += e.height + GAP;
			return box;
		});
		const last = y - GAP;
		bottom = Math.max(bottom, last);
		return el(
			"g",
			{ class: `diagram-timeline-period ${colour(p, i)}` },
			el("path", {
				class: "diagram-timeline-connector",
				d: `M${cx} ${periodTop + periodH}V${p.events.length ? last : lineY}`,
			}),
			el("rect", {
				class: "diagram-timeline-period-box",
				x: x0,
				y: periodTop,
				width: w,
				height: periodH,
			}),
			textBlock(
				p.label.text,
				{ x: cx, y: periodTop + periodH / 2 },
				FontSize.label,
				"diagram-timeline-period-text",
			),
			...events,
		);
	});

	const axis = el("path", {
		class: "diagram-edge",
		d: `M0 ${lineY}H${right + 12}`,
		"marker-end": `url(#${ctx.id}-arrow)`,
	});

	return frame({
		type: "timeline",
		title: t.title,
		width: right + 16,
		height: bottom,
		defs: markers(ctx.id),
		body: [...sections, axis, ...columns].join(""),
	});
});
