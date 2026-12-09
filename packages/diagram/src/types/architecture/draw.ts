import { Effect } from "effect";

import { frame, markers } from "../../frame.ts";
import { FontSize, LINE_HEIGHT, measureLines, TextMeasure } from "../../measure.ts";
import { type Box, el, num, type Point, textBlock } from "../../svg.ts";
import type { DrawContext } from "../types.ts";
import type { ArchEdge, Architecture, End, Icon, Side } from "./parse.ts";

const CELL_W = 180;
const CELL_H = 170;
const ICON = 56;
const GROUP_PAD = 20;
const MARGIN = 16;

const STEP: Readonly<Record<Side, Point>> = {
	L: { x: -1, y: 0 },
	R: { x: 1, y: 0 },
	T: { x: 0, y: -1 },
	B: { x: 0, y: 1 },
};

/**
 * The grid offset from an edge's first node to its second: `a:R -- L:b` puts b right of a,
 * `a:R -- T:b` right and below. Sides that give no direction put b below.
 */
const offsetOf = (e: ArchEdge): Point => {
	const x = Math.sign(STEP[e.from.side].x - STEP[e.to.side].x);
	const y = Math.sign(STEP[e.from.side].y - STEP[e.to.side].y);
	return x === 0 && y === 0 ? { x: 0, y: 1 } : { x, y };
};

/** Places each node on a grid cell by walking the edges from the first node. */
const gridOf = (model: Architecture) => {
	const cells = new Map<string, Point>();
	const taken = new Set<string>();
	const put = (id: string, at: Point, step: Point) => {
		let p = at;
		while (taken.has(`${p.x},${p.y}`)) p = { x: p.x + step.x, y: p.y + step.y };
		cells.set(id, p);
		taken.add(`${p.x},${p.y}`);
	};
	for (const root of model.nodes) {
		if (cells.has(root.id)) continue;
		const right = Math.max(-2, ...[...cells.values()].map((p) => p.x));
		put(root.id, { x: right + 2, y: 0 }, { x: 0, y: 1 });
		const queue = [root.id];
		while (queue.length) {
			const id = queue.shift()!;
			const at = cells.get(id)!;
			for (const e of model.edges) {
				const d = offsetOf(e);
				if (e.from.id === id && !cells.has(e.to.id)) {
					put(e.to.id, { x: at.x + d.x, y: at.y + d.y }, d);
					queue.push(e.to.id);
				} else if (e.to.id === id && !cells.has(e.from.id)) {
					const back = { x: -d.x, y: -d.y };
					put(e.from.id, { x: at.x + back.x, y: at.y + back.y }, back);
					queue.push(e.from.id);
				}
			}
		}
	}
	return cells;
};

const glyph = (icon: Icon | undefined, b: Box) => {
	const { x, y, width: w, height: h } = b;
	const cx = x + w / 2;
	const cy = y + h / 2;
	const path = (d: string) => el("path", { class: "diagram-arch-glyph", d });
	switch (icon) {
		case "server":
			return [0, 1, 2]
				.map((i) => {
					const ry = y + h * (0.2 + i * 0.22);
					return (
						el("rect", {
							class: "diagram-arch-glyph",
							x: x + w * 0.2,
							y: ry,
							width: w * 0.6,
							height: h * 0.16,
							rx: 2,
						}) +
						el("circle", {
							class: "diagram-arch-dot",
							cx: x + w * 0.3,
							cy: ry + h * 0.08,
							r: w * 0.03,
						})
					);
				})
				.join("");
		case "database": {
			const rx = w * 0.28;
			const ry = h * 0.08;
			const top = y + h * 0.24;
			const bottom = y + h * 0.76;
			return (
				path(
					`M${num(cx - rx)} ${num(top)}V${num(bottom)}A${num(rx)} ${num(ry)} 0 0 0 ${num(cx + rx)} ${num(bottom)}V${num(top)}`,
				) +
				el("ellipse", { class: "diagram-arch-glyph", cx, cy: top, rx, ry }) +
				path(`M${num(cx - rx)} ${num(cy)}A${num(rx)} ${num(ry)} 0 0 0 ${num(cx + rx)} ${num(cy)}`)
			);
		}
		case "disk":
			return (
				el("circle", { class: "diagram-arch-glyph", cx, cy, r: w * 0.28 }) +
				el("circle", { class: "diagram-arch-dot", cx, cy, r: w * 0.06 })
			);
		case "internet": {
			const r = w * 0.28;
			return (
				el("circle", { class: "diagram-arch-glyph", cx, cy, r }) +
				el("ellipse", { class: "diagram-arch-glyph", cx, cy, rx: r * 0.45, ry: r }) +
				path(`M${num(cx - r)} ${num(cy)}H${num(cx + r)}`)
			);
		}
		case "cloud": {
			const s = w / 56;
			const at = (px: number, py: number) => `${num(x + px * s)} ${num(y + py * s)}`;
			const arc = (r: number, px: number, py: number) =>
				`A${num(r * s)} ${num(r * s)} 0 0 1 ${at(px, py)}`;
			return path(`M${at(17, 38)}${arc(7, 16, 24)}${arc(10, 35, 20)}${arc(9, 40, 38)}Z`);
		}
		case undefined:
			return "";
	}
};

/** Services as icon tiles on a grid, placed by the sides their edges name, with orthogonal edges. */
export const draw = Effect.fn("architecture.draw")(function* (
	model: Architecture,
	ctx: DrawContext,
) {
	const measure = yield* TextMeasure;
	const cells = gridOf(model);
	const minX = Math.min(0, ...[...cells.values()].map((p) => p.x));
	const minY = Math.min(0, ...[...cells.values()].map((p) => p.y));
	const centre = (id: string): Point => {
		const c = cells.get(id)!;
		return { x: (c.x - minX) * CELL_W + CELL_W / 2, y: (c.y - minY) * CELL_H + ICON / 2 + 24 };
	};
	const labels = new Map(
		model.nodes.map((n) => [n.id, measureLines(measure, n.label, FontSize.small)]),
	);

	/** A node's full extent: its tile and the label below it. */
	const extentOf = (id: string): Box => {
		const c = centre(id);
		const node = model.nodes.find((n) => n.id === id)!;
		if (node.kind === "junction") return { x: c.x - 4, y: c.y - 4, width: 8, height: 8 };
		const l = labels.get(id)!;
		const width = Math.max(ICON, l.width);
		return { x: c.x - width / 2, y: c.y - ICON / 2, width, height: ICON + 6 + l.height };
	};

	const titleH = FontSize.small * LINE_HEIGHT + 8;
	const groupBoxes = new Map<string, Box>();
	const boxOf = (id: string): Box | undefined => {
		const known = groupBoxes.get(id);
		if (known) return known;
		const inner = [
			...model.nodes.filter((n) => n.parent === id).map((n) => extentOf(n.id)),
			...model.groups.filter((g) => g.parent === id).flatMap((g) => boxOf(g.id) ?? []),
		];
		if (!inner.length) return undefined;
		const x = Math.min(...inner.map((b) => b.x)) - GROUP_PAD;
		const y = Math.min(...inner.map((b) => b.y)) - GROUP_PAD - titleH;
		const right = Math.max(...inner.map((b) => b.x + b.width)) + GROUP_PAD;
		const bottom = Math.max(...inner.map((b) => b.y + b.height)) + GROUP_PAD;
		const box = { x, y, width: right - x, height: bottom - y };
		groupBoxes.set(id, box);
		return box;
	};
	model.groups.forEach((g) => boxOf(g.id));

	/** Where an edge leaves a node (or the node's group) on a side. */
	const anchor = (end: End): Point => {
		const c = centre(end.id);
		const node = model.nodes.find((n) => n.id === end.id)!;
		if (node.kind === "junction") return c;
		const b = end.group && node.parent ? groupBoxes.get(node.parent)! : extentOf(end.id);
		const tile = end.group ? b : { ...b, x: c.x - ICON / 2, width: ICON };
		switch (end.side) {
			case "L":
				return { x: tile.x, y: c.y };
			case "R":
				return { x: tile.x + tile.width, y: c.y };
			case "T":
				return { x: c.x, y: b.y };
			case "B":
				return { x: c.x, y: b.y + b.height };
		}
	};

	const horizontal = (s: Side) => s === "L" || s === "R";
	const arrow = `url(#${ctx.id}-arrow)`;
	const edges = model.edges.map((e) => {
		const a = anchor(e.from);
		const b = anchor(e.to);
		const ha = horizontal(e.from.side);
		const hb = horizontal(e.to.side);
		const mid =
			ha && hb
				? `H${num((a.x + b.x) / 2)}V${num(b.y)}`
				: !ha && !hb
					? `V${num((a.y + b.y) / 2)}H${num(b.x)}`
					: "";
		const turn = ha && !hb ? `H${num(b.x)}` : !ha && hb ? `V${num(b.y)}` : "";
		return el("path", {
			class: "diagram-edge diagram-arch-edge",
			d: `M${num(a.x)} ${num(a.y)}${mid}${turn}L${num(b.x)} ${num(b.y)}`,
			"marker-start": e.from.arrow ? arrow : undefined,
			"marker-end": e.to.arrow ? arrow : undefined,
		});
	});

	const groups = model.groups.flatMap((g) => {
		const b = groupBoxes.get(g.id);
		if (!b) return [];
		const iconSize = g.icon ? 16 : 0;
		const ty = b.y + 8 + (FontSize.small * LINE_HEIGHT) / 2;
		return [
			el(
				"g",
				{ class: "diagram-arch-group" },
				el("rect", { class: "diagram-arch-group-box", ...b }),
				g.icon ? glyph(g.icon, { x: b.x + 8, y: ty - 8, width: iconSize, height: iconSize }) : "",
				textBlock(
					g.label,
					{ x: b.x + 10 + iconSize, y: ty },
					FontSize.small,
					"diagram-arch-group-title",
					"start",
				),
			),
		];
	});

	const nodes = model.nodes.map((n) => {
		const c = centre(n.id);
		if (n.kind === "junction")
			return el("circle", { class: "diagram-arch-junction", cx: c.x, cy: c.y, r: 4 });
		const tile = { x: c.x - ICON / 2, y: c.y - ICON / 2, width: ICON, height: ICON };
		const l = labels.get(n.id)!;
		return el(
			"g",
			{ class: "diagram-arch-service" },
			el("rect", { class: "diagram-arch-tile", ...tile }),
			glyph(n.icon, tile),
			textBlock(
				n.label,
				{ x: c.x, y: tile.y + ICON + 6 + l.height / 2 },
				FontSize.small,
				"diagram-arch-label",
			),
		);
	});

	// Groups can reach past the grid's top left, so shift everything into view.
	const boxes = [...model.nodes.map((n) => extentOf(n.id)), ...groupBoxes.values()];
	const left = Math.min(...boxes.map((b) => b.x)) - MARGIN;
	const top = Math.min(...boxes.map((b) => b.y)) - MARGIN;
	const width = Math.max(...boxes.map((b) => b.x + b.width)) + MARGIN - left;
	const height = Math.max(...boxes.map((b) => b.y + b.height)) + MARGIN - top;

	return frame({
		type: "architecture",
		title: model.title,
		width,
		height,
		defs: markers(ctx.id),
		body: el(
			"g",
			{ transform: `translate(${num(-left)} ${num(-top)})` },
			...groups,
			...edges,
			...nodes,
		),
	});
});
