import { Effect } from "effect";

import { frame } from "../../frame.ts";
import { FontSize, TextMeasure } from "../../measure.ts";
import { el, num, type Point, textBlock } from "../../svg.ts";
import type { DrawContext } from "../types.ts";
import type { Commit, GitGraph } from "./parse.ts";

const R = 9;
const STEP = 52;
const LANE = 64;
const CURVE = 14;
const PILL_H = 22;
const CHIP_PAD = 5;
const CHIP_H = 18;

/** Five hues, cycled by lane. */
const hue = (lane: number) => (lane % 5) + 1;

export const draw = Effect.fn("gitgraph.draw")(function* (graph: GitGraph, _ctx: DrawContext) {
	const measure = yield* TextMeasure;
	const lr = graph.direction === "LR";
	const laneOf = new Map(graph.branches.map((b, i) => [b.name, i]));
	const commitOf = new Map(graph.commits.map((c) => [c.id, c]));
	const indexOf = new Map(graph.commits.map((c, i) => [c.id, i]));

	const labelOf = (c: Commit) => (c.kind === "cherry-pick" ? `↳ ${c.source}` : c.label);
	const labelWidth = Math.max(
		0,
		...graph.commits.map((c) => {
			const text = labelOf(c);
			return text ? measure.width(text, FontSize.small) + 2 * CHIP_PAD : 0;
		}),
	);
	const nameWidth = Math.max(
		...graph.branches.map((b) => measure.width(b.name, FontSize.small, true) + 20),
	);
	// Along time: room for each commit's label when labels sit beside the line of commits.
	const step = lr ? Math.max(STEP, labelWidth + 14) : STEP;
	// Across lanes: room for labels and tags beside each commit.
	const tagWidth = Math.max(
		0,
		...graph.commits.map((c) => (c.tag ? measure.width(c.tag, FontSize.small) + 16 : 0)),
	);
	const lane = lr ? LANE : Math.max(LANE, labelWidth + tagWidth + 2 * R + 28);
	const start = lr ? nameWidth + 24 : PILL_H + 24;
	const length = start + Math.max(0, graph.commits.length - 1) * step + R + 8;
	const across = (graph.branches.length - 1) * lane;

	// Lay out in (t, l): t runs with time, l across lanes; then map to x, y.
	const offsetL = lr ? 36 : nameWidth / 2;
	const at = (t: number, l: number): Point => {
		if (lr) return { x: t, y: l + offsetL };
		if (graph.direction === "TB") return { x: l + offsetL, y: t };
		return { x: l + offsetL, y: length - t };
	};
	const pos = (c: Commit) => ({
		t: start + indexOf.get(c.id)! * step,
		l: laneOf.get(c.branch)! * lane,
	});
	const path = (ps: ReadonlyArray<readonly [string, ...Array<{ t: number; l: number }>]>) =>
		ps
			.map(
				([cmd, ...pts]) =>
					cmd +
					pts
						.map((p) => {
							const q = at(p.t, p.l);
							return `${num(q.x)} ${num(q.y)}`;
						})
						.join(" "),
			)
			.join("");

	const lanes = graph.branches.map((b, i) => {
		const first = graph.commits.find((c) => c.branch === b.name);
		const from = first ? Math.max(start, pos(first).t - step) : start;
		const pill = at(lr ? 0 : start - PILL_H - 12, i * lane);
		const w = measure.width(b.name, FontSize.small, true) + 20;
		const box = lr
			? { x: pill.x, y: pill.y - PILL_H / 2 }
			: { x: pill.x - w / 2, y: graph.direction === "TB" ? pill.y : pill.y - PILL_H };
		return el(
			"g",
			{ class: `diagram-git-branch diagram-git-hue-${hue(i)}` },
			el("path", {
				class: "diagram-git-lane",
				d: path([
					["M", { t: from, l: i * lane }],
					["L", { t: length - R - 8, l: i * lane }],
				]),
			}),
			el("rect", {
				class: "diagram-git-name-box",
				x: box.x,
				y: box.y,
				width: w,
				height: PILL_H,
				rx: PILL_H / 2,
			}),
			textBlock(
				b.name,
				{ x: box.x + w / 2, y: box.y + PILL_H / 2 },
				FontSize.small,
				"diagram-git-name",
			),
		);
	});

	const links = graph.commits.flatMap((c) =>
		c.parents.map((p, n) => {
			const parent = commitOf.get(p)!;
			const a = pos(parent);
			const b = pos(c);
			const toward = Math.sign(b.l - a.l);
			const merging = c.kind === "merge" && n === 1;
			const d =
				a.l === b.l
					? path([
							["M", a],
							["L", b],
						])
					: merging
						? path([
								["M", a],
								["L", { t: b.t - CURVE, l: a.l }],
								["Q", { t: b.t, l: a.l }, { t: b.t, l: a.l + toward * CURVE }],
								["L", b],
							])
						: path([
								["M", a],
								["L", { t: a.t, l: b.l - toward * CURVE }],
								["Q", { t: a.t, l: b.l }, { t: a.t + CURVE, l: b.l }],
								["L", b],
							]);
			const colour = hue(laneOf.get(merging ? parent.branch : c.branch)!);
			return el("path", { class: `diagram-git-link diagram-git-hue-${colour}`, d });
		}),
	);

	const dots = graph.commits.map((c) => {
		const { t, l } = pos(c);
		const p = at(t, l);
		const cls = `diagram-git-commit diagram-git-${c.kind} diagram-git-${c.type} diagram-git-hue-${hue(laneOf.get(c.branch)!)}`;
		const mark =
			c.type === "highlight"
				? el("rect", {
						class: "diagram-git-dot",
						x: p.x - R,
						y: p.y - R,
						width: 2 * R,
						height: 2 * R,
					})
				: el("circle", { class: "diagram-git-dot", cx: p.x, cy: p.y, r: R });
		const inner =
			c.type === "reverse"
				? el("path", {
						class: "diagram-git-mark",
						d: `M${num(p.x - 4)} ${num(p.y - 4)}L${num(p.x + 4)} ${num(p.y + 4)}M${num(p.x + 4)} ${num(p.y - 4)}L${num(p.x - 4)} ${num(p.y + 4)}`,
					})
				: c.kind === "merge"
					? el("circle", { class: "diagram-git-mark-dot", cx: p.x, cy: p.y, r: 3.5 })
					: "";
		const text = labelOf(c);
		let label = "";
		if (text) {
			// A chip under the label, as edge labels have.
			const w = measure.width(text, FontSize.small) + 2 * CHIP_PAD;
			const box = lr ? { x: p.x - w / 2, y: p.y + R + 4 } : { x: p.x + R + 6, y: p.y - CHIP_H / 2 };
			label =
				el("rect", {
					class: "diagram-git-label-box",
					x: box.x,
					y: box.y,
					width: w,
					height: CHIP_H,
				}) +
				textBlock(
					text,
					{ x: box.x + w / 2, y: box.y + CHIP_H / 2 },
					FontSize.small,
					"diagram-git-label",
				);
		}
		let tag = "";
		if (c.tag) {
			const w = measure.width(c.tag, FontSize.small) + 12;
			const box = lr
				? { x: p.x - w / 2, y: p.y - R - 8 - 20 }
				: { x: p.x - R - 8 - w, y: p.y - 10 };
			tag = el(
				"g",
				{ class: "diagram-git-tag" },
				el("rect", { class: "diagram-git-tag-box", x: box.x, y: box.y, width: w, height: 20 }),
				textBlock(
					c.tag,
					{ x: box.x + w / 2, y: box.y + 10 },
					FontSize.small,
					"diagram-git-tag-text",
				),
			);
		}
		return el("g", { class: cls }, mark, inner, label, tag);
	});

	const width = lr ? length : across + offsetL + Math.max(nameWidth / 2, R + 8 + labelWidth);
	const height = lr ? across + offsetL + R + 24 : length;
	// Tags left of the first lane in TB/BT need room.
	const shift = lr ? 0 : Math.max(0, tagWidth + R + 8 - offsetL);
	return frame({
		type: "gitgraph",
		title: graph.title,
		width: width + shift,
		height,
		body: el("g", { transform: `translate(${num(shift)} 0)` }, ...lanes, ...links, ...dots),
	});
});
