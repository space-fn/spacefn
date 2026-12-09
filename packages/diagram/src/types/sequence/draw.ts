import { Effect } from "effect";

import { frame, markers } from "../../frame.ts";
import { FontSize, LINE_HEIGHT, measureLines, TextMeasure } from "../../measure.ts";
import { el, textBlock } from "../../svg.ts";
import type { DrawContext } from "../types.ts";
import type { BlockKind, Message, Participant, Sequence } from "./parse.ts";

const PAD_X = 16;
const PAD_Y = 10;
const GAP = 40;
const NOTE_PAD = 10;
const BAR = 10;
const SELF = 30;
const BLOCK_PAD = 12;

interface Block {
	kind: BlockKind;
	text: string;
	top: number;
	branches: Array<{ y: number; text: string }>;
	minX: number;
	maxX: number;
}

export const draw = Effect.fn("sequence.draw")(function* (seq: Sequence, ctx: DrawContext) {
	const measure = yield* TextMeasure;
	const size = (text: string, font: FontSize = FontSize.label, bold = false) =>
		measureLines(measure, text, font, bold);
	const index = new Map(seq.participants.map((p, i) => [p.id, i]));
	const col = (id: string) => index.get(id)!;

	// Header boxes.
	const boxes = seq.participants.map((p) => {
		const t = size(p.label);
		return {
			width: Math.max(t.width + 2 * PAD_X, 80),
			height: t.height + 2 * PAD_Y + (p.kind === "actor" ? 40 : 0),
		};
	});
	const headH = Math.max(40, ...boxes.map((b) => b.height));

	// Columns: wide enough for each box, then pushed apart for the labels between them.
	const cx: number[] = [];
	seq.participants.forEach((_, i) => {
		cx[i] =
			i === 0
				? boxes[0]!.width / 2
				: cx[i - 1]! + boxes[i - 1]!.width / 2 + GAP + boxes[i]!.width / 2;
	});
	const need = (i: number, j: number, d: number) => {
		if (j >= cx.length || i < 0) return;
		const short = d - (cx[j]! - cx[i]!);
		if (short > 0) for (let k = j; k < cx.length; k++) cx[k]! += short;
	};
	const constraints: Array<[number, number, number]> = [];
	for (const e of seq.events) {
		if (e._tag === "Message") {
			const w = size(e.text, FontSize.small).width + (e.number !== undefined ? 24 : 0);
			const [a, b] = [col(e.from), col(e.to)];
			if (a === b) constraints.push([a, a + 1, w + SELF + 16]);
			else constraints.push([Math.min(a, b), Math.max(a, b), w + 32]);
		} else if (e._tag === "Note") {
			const w = size(e.text, FontSize.small).width + 2 * NOTE_PAD;
			const [a, b] = e.actors.map(col) as [number, number | undefined];
			if (e.placement === "left")
				constraints.push([a - 1, a, w + 20 + (boxes[a - 1]?.width ?? 0) / 2]);
			else if (e.placement === "right")
				constraints.push([a, a + 1, w + 20 + (boxes[a + 1]?.width ?? 0) / 2]);
			else if (b !== undefined && b !== a)
				constraints.push([Math.min(a, b), Math.max(a, b), w - 2 * NOTE_PAD]);
		}
	}
	for (const [i, j, d] of constraints.sort((x, y) => x[1] - y[1])) need(i, j, d);

	// Walk down the page.
	let minX = 0;
	let maxX = cx.length ? cx.at(-1)! + boxes.at(-1)!.width / 2 : 0;
	const widen = (a: number, b: number) => {
		minX = Math.min(minX, a);
		maxX = Math.max(maxX, b);
		for (const blk of open) {
			blk.minX = Math.min(blk.minX, a);
			blk.maxX = Math.max(blk.maxX, b);
		}
	};
	const open: Block[] = [];
	const blocks: string[] = [];
	const blockLabels: string[] = [];
	const messages: string[] = [];
	const notes: string[] = [];
	const bars: string[] = [];
	const activeSince = new Map<string, number[]>();
	const depth = (id: string) => activeSince.get(id)?.length ?? 0;
	const edge = (id: string, toward: number) => {
		const d = depth(id);
		const c = cx[col(id)]!;
		if (d === 0) return c;
		return toward >= c ? c + BAR / 2 + (d - 1) * (BAR / 2) : c - BAR / 2 + (d - 1) * (BAR / 2);
	};
	let y = headH + 20;
	let lastLine = y;

	for (const e of seq.events) {
		switch (e._tag) {
			case "Message": {
				const t = size(e.text, FontSize.small);
				y += t.height + 6;
				messages.push(drawMessage(e, y, t, edge, cx[col(e.from)]!, cx[col(e.to)]!, ctx, widen));
				lastLine = y;
				y += e.from === e.to ? 20 + 16 : 16;
				break;
			}
			case "Note": {
				const t = size(e.text, FontSize.small);
				const w = t.width + 2 * NOTE_PAD;
				const h = t.height + 2 * NOTE_PAD - 4;
				const cs = e.actors.map((a) => cx[col(a)]!);
				const [l, r] = [Math.min(...cs), Math.max(...cs)];
				const x =
					e.placement === "left"
						? l - 14 - w
						: e.placement === "right"
							? l + 14
							: Math.min(l - 14, (l + r) / 2 - w / 2);
				const width = e.placement === "over" ? Math.max(w, r - l + 28) : w;
				notes.push(
					el(
						"g",
						{ class: "diagram-seq-note" },
						el("rect", { class: "diagram-seq-note-box", x, y, width, height: h }),
						textBlock(
							e.text,
							{ x: x + width / 2, y: y + h / 2 },
							FontSize.small,
							"diagram-seq-note-text",
						),
					),
				);
				widen(x, x + width);
				y += h + 14;
				break;
			}
			case "Activation": {
				const stack = activeSince.get(e.actor) ?? [];
				activeSince.set(e.actor, stack);
				if (e.active) stack.push(lastLine);
				else {
					const top = stack.pop()!;
					const d = stack.length;
					bars.push(
						el("rect", {
							class: "diagram-seq-activation",
							x: cx[col(e.actor)]! - BAR / 2 + d * (BAR / 2),
							y: top,
							width: BAR,
							height: Math.max(lastLine - top, 12),
						}),
					);
				}
				break;
			}
			case "BlockStart": {
				const t = size(e.text || " ", FontSize.small);
				y += 8;
				open.push({
					kind: e.kind,
					text: e.text,
					top: y,
					branches: [],
					minX: Infinity,
					maxX: -Infinity,
				});
				y += e.kind === "rect" ? 8 : t.height + 12;
				break;
			}
			case "BlockBranch": {
				const t = size(e.text || " ", FontSize.small);
				y += 6;
				open.at(-1)!.branches.push({ y, text: e.text });
				y += t.height + 10;
				break;
			}
			case "BlockEnd": {
				const blk = open.pop()!;
				y += 6;
				const fallback = cx.length ? [cx[0]!, cx.at(-1)!] : [0, 0];
				let l = Number.isFinite(blk.minX) ? blk.minX : fallback[0]!;
				let r = Number.isFinite(blk.maxX) ? blk.maxX : fallback[1]!;
				const tab = size(blk.kind, FontSize.small, true).width + 16;
				const label = blk.text ? size(`[${blk.text}]`, FontSize.small).width + 8 : 0;
				l -= BLOCK_PAD;
				r = Math.max(r + BLOCK_PAD, l + tab + label + 8);
				const [back, front] = drawBlock(blk, { l, r, bottom: y }, tab);
				blocks.push(back);
				blockLabels.push(front);
				widen(l, r);
				y += 10;
				break;
			}
		}
	}
	// Activations still open run to the bottom.
	for (const [actor, stack] of activeSince)
		stack.forEach((top, d) =>
			bars.push(
				el("rect", {
					class: "diagram-seq-activation",
					x: cx[col(actor)]! - BAR / 2 + d * (BAR / 2),
					y: top,
					width: BAR,
					height: Math.max(y - top, 12),
				}),
			),
		);

	const bottom = y + 8;
	const lifelines = seq.participants.map((_, i) =>
		el("path", { class: "diagram-seq-lifeline", d: `M${cx[i]} ${headH}V${bottom}` }),
	);
	const heads = seq.participants.flatMap((p, i) => [
		drawParticipant(p, cx[i]!, 0, boxes[i]!.width, headH),
		drawParticipant(p, cx[i]!, bottom, boxes[i]!.width, headH),
	]);
	minX = Math.min(minX, ...seq.participants.map((_, i) => cx[i]! - boxes[i]!.width / 2));

	return frame({
		type: "sequence",
		title: seq.title,
		width: maxX - minX,
		height: bottom + headH,
		defs:
			markers(ctx.id) +
			el(
				"marker",
				{
					id: `${ctx.id}-open`,
					class: "diagram-marker diagram-marker-cross",
					viewBox: "0 0 10 10",
					refX: 9,
					refY: 5,
					markerWidth: 9,
					markerHeight: 9,
					orient: "auto",
					markerUnits: "userSpaceOnUse",
				},
				el("path", { d: "M1 1L9 5L1 9" }),
			),
		body: el(
			"g",
			{ transform: `translate(${-minX} 0)` },
			...lifelines,
			...blocks,
			...bars,
			...messages,
			...blockLabels,
			...notes,
			...heads,
		),
	});
});

const drawParticipant = (
	p: Participant,
	cx: number,
	top: number,
	width: number,
	height: number,
) => {
	if (p.kind === "actor") {
		const h = 34;
		const y = top + 4;
		return el(
			"g",
			{ class: "diagram-seq-actor" },
			el("circle", { class: "diagram-shape", cx, cy: y + 7, r: 7 }),
			el("path", {
				class: "diagram-shape-line",
				d: `M${cx} ${y + 14}V${y + 24}M${cx - 10} ${y + 18}H${cx + 10}M${cx - 9} ${y + h}L${cx} ${y + 24}L${cx + 9} ${y + h}`,
			}),
			textBlock(
				p.label,
				{ x: cx, y: top + h + (height - h) / 2 + 2 },
				FontSize.label,
				"diagram-label",
			),
		);
	}
	return el(
		"g",
		{ class: "diagram-seq-participant" },
		el("rect", { class: "diagram-shape", x: cx - width / 2, y: top, width, height }),
		textBlock(p.label, { x: cx, y: top + height / 2 }, FontSize.label, "diagram-label"),
	);
};

const drawMessage = (
	m: Message,
	y: number,
	text: { width: number; height: number },
	edge: (id: string, toward: number) => number,
	from: number,
	to: number,
	ctx: DrawContext,
	widen: (a: number, b: number) => void,
) => {
	const cls = `diagram-edge diagram-seq-message diagram-edge-${m.stroke === "dotted" ? "dotted" : "solid"}`;
	const head =
		m.head === "none"
			? undefined
			: `url(#${ctx.id}-${m.head === "cross" ? "cross" : m.head === "open" ? "open" : "arrow"})`;
	const badge = (x: number) =>
		m.number === undefined
			? ""
			: el(
					"g",
					{ class: "diagram-seq-number" },
					el("circle", { class: "diagram-seq-number-dot", cx: x, cy: y, r: 9 }),
					textBlock(String(m.number), { x, y }, FontSize.small, "diagram-seq-number-text"),
				);
	const numberW = m.number === undefined ? 0 : 22;
	if (from === to) {
		const x = edge(m.from, from + 1);
		const path = el("path", {
			class: cls,
			d: `M${x} ${y}H${x + SELF}V${y + 20}H${x}`,
			"marker-end": head,
		});
		const lx = from + 8 + numberW;
		widen(from - 10, Math.max(x + SELF, lx + text.width));
		return el(
			"g",
			{ class: "diagram-seq-message-group" },
			path,
			textBlock(
				m.text,
				{ x: lx, y: y - text.height / 2 - 4 },
				FontSize.small,
				"diagram-edge-label",
				"start",
			),
			badge(from),
		);
	}
	const x1 = edge(m.from, to);
	const x2 = edge(m.to, from);
	widen(Math.min(x1, x2), Math.max(x1, x2));
	const mid = (from + to) / 2 + (m.number === undefined ? 0 : ((to > from ? 1 : -1) * numberW) / 2);
	return el(
		"g",
		{ class: "diagram-seq-message-group" },
		el("path", { class: cls, d: `M${x1} ${y}H${x2}`, "marker-end": head }),
		textBlock(m.text, { x: mid, y: y - text.height / 2 - 4 }, FontSize.small, "diagram-edge-label"),
		badge(x1),
	);
};

/** The block's box, drawn behind messages, and its labels, drawn over lifelines and activations. */
const drawBlock = (
	b: Block,
	at: { l: number; r: number; bottom: number },
	tab: number,
): [back: string, front: string] => {
	const { l, r, bottom } = at;
	const lh = FontSize.small * LINE_HEIGHT;
	const box = el("rect", {
		class: `diagram-seq-block diagram-seq-block-${b.kind}`,
		x: l,
		y: b.top,
		width: r - l,
		height: bottom - b.top,
	});
	if (b.kind === "rect") return [box, ""];
	const th = lh + 6;
	const dividers = b.branches.map((br) =>
		el("path", { class: "diagram-seq-block-divider", d: `M${l} ${br.y}H${r}` }),
	);
	return [
		el("g", { class: "diagram-seq-frame" }, box, ...dividers),
		el(
			"g",
			{ class: "diagram-seq-frame-labels" },
			el("path", {
				class: "diagram-seq-block-tab",
				d: `M${l} ${b.top}H${l + tab}V${b.top + th - 6}L${l + tab - 6} ${b.top + th}H${l}Z`,
			}),
			textBlock(
				b.kind,
				{ x: l + (tab - 4) / 2, y: b.top + th / 2 },
				FontSize.small,
				"diagram-seq-block-kind",
			),
			b.text
				? textBlock(
						`[${b.text}]`,
						{ x: l + tab + 8, y: b.top + th / 2 },
						FontSize.small,
						"diagram-seq-block-text",
						"start",
					)
				: "",
			...b.branches.map((br) =>
				br.text
					? textBlock(
							`[${br.text}]`,
							{ x: (l + r) / 2, y: br.y + lh / 2 + 4 },
							FontSize.small,
							"diagram-seq-block-text",
						)
					: "",
			),
		),
	];
};
