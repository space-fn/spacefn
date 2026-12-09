import { Effect } from "effect";

import { frame } from "../../frame.ts";
import { FontSize, LINE_HEIGHT, TextMeasure } from "../../measure.ts";
import { el, textBlock } from "../../svg.ts";
import type { DrawContext } from "../types.ts";
import type { Kanban, Priority } from "./parse.ts";

const COL_W = 220;
const COL_GAP = 16;
const COL_PAD = 10;
const HEAD_H = 40;
const CARD_PAD = 12;
const CARD_GAP = 8;
const BAR = 3;
const META_H = 20;

const PRIORITY_CLASS: Record<Priority, string> = {
	"Very High": "very-high",
	High: "high",
	Low: "low",
	"Very Low": "very-low",
};

/** Greedy word wrap to `max` px; a word longer than `max` keeps its own line. */
const wrap = (measure: TextMeasure["Service"], text: string, size: FontSize, max: number) =>
	text.split("\n").flatMap((para) => {
		const lines: string[] = [];
		let line = "";
		for (const word of para.split(/\s+/).filter(Boolean)) {
			const next = line ? `${line} ${word}` : word;
			if (line && measure.width(next, size) > max) {
				lines.push(line);
				line = word;
			} else line = next;
		}
		lines.push(line);
		return lines;
	});

/** Columns side by side, cards stacked in each; text wraps to the column width. */
export const draw = Effect.fn("kanban.draw")(function* (board: Kanban, _ctx: DrawContext) {
	const measure = yield* TextMeasure;
	const lineH = FontSize.label * LINE_HEIGHT;
	const width = Math.max(
		COL_W,
		...board.columns.map((c) => measure.width(c.label, FontSize.label, true) + 2 * COL_PAD + 40),
	);
	const textMax = width - 2 * COL_PAD - 2 * CARD_PAD - BAR;

	const columns = board.columns.map((column) => {
		let y = HEAD_H;
		const cards = column.cards.map((card) => {
			const lines = wrap(measure, card.label, FontSize.label, textMax);
			const meta = [card.ticket, card.priority].filter(Boolean).join(" · ");
			const hasMeta = meta !== "" || card.assigned !== undefined;
			const height = lines.length * lineH + 2 * CARD_PAD + (hasMeta ? META_H : 0);
			const placed = { card, lines, meta, height, y };
			y += height + CARD_GAP;
			return placed;
		});
		return { column, cards, height: y - CARD_GAP + COL_PAD };
	});
	const height = Math.max(HEAD_H + 2 * COL_PAD, ...columns.map((c) => c.height));

	const body = columns.map(({ column, cards }, i) => {
		const x = i * (width + COL_GAP);
		const hue = (i % 5) + 1;
		const head = [
			el("rect", { class: "diagram-kanban-column", x, y: 0, width, height }),
			el("path", {
				class: `diagram-kanban-accent diagram-kanban-hue-${hue}`,
				d: `M${x + COL_PAD} ${HEAD_H - 6}H${x + width - COL_PAD}`,
			}),
			textBlock(
				column.label.replace(/\n/g, " "),
				{ x: x + COL_PAD + 2, y: HEAD_H / 2 - 3 },
				FontSize.label,
				"diagram-kanban-column-title",
				"start",
			),
			textBlock(
				String(column.cards.length),
				{ x: x + width - COL_PAD - 2, y: HEAD_H / 2 - 3 },
				FontSize.small,
				"diagram-kanban-count",
				"end",
			),
		];
		const items = cards.map(({ card, lines, meta, height: h, y }) => {
			const cx = x + COL_PAD;
			const cw = width - 2 * COL_PAD;
			const textX = cx + CARD_PAD + BAR;
			const textTop = y + CARD_PAD;
			return el(
				"g",
				{
					class: `diagram-kanban-item${card.priority ? ` diagram-kanban-priority-${PRIORITY_CLASS[card.priority]}` : ""}`,
				},
				el("rect", { class: "diagram-kanban-card", x: cx, y, width: cw, height: h }),
				card.priority
					? el("rect", {
							class: "diagram-kanban-bar",
							x: cx + 5,
							y: y + 8,
							width: BAR,
							height: h - 16,
							rx: BAR / 2,
						})
					: "",
				textBlock(
					lines.join("\n"),
					{ x: textX, y: textTop + (lines.length * lineH) / 2 },
					FontSize.label,
					"diagram-kanban-text",
					"start",
				),
				meta
					? textBlock(
							meta,
							{ x: textX, y: y + h - CARD_PAD - META_H / 2 + 4 },
							FontSize.small,
							"diagram-kanban-meta",
							"start",
						)
					: "",
				card.assigned
					? textBlock(
							card.assigned,
							{ x: cx + cw - CARD_PAD, y: y + h - CARD_PAD - META_H / 2 + 4 },
							FontSize.small,
							"diagram-kanban-meta diagram-kanban-assigned",
							"end",
						)
					: "",
			);
		});
		return el("g", { class: "diagram-kanban-lane" }, ...head, ...items);
	});

	return frame({
		type: "kanban",
		title: board.title,
		width: board.columns.length * (width + COL_GAP) - COL_GAP,
		height,
		body: body.join(""),
	});
});
