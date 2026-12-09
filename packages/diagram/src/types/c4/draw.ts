import { Effect } from "effect";

import { frame, markers } from "../../frame.ts";
import { layoutGraph } from "../../layout/graph.ts";
import { FontSize, LINE_HEIGHT, TextMeasure } from "../../measure.ts";
import { type Box, edgeLine, el, num, textBlock } from "../../svg.ts";
import type { DrawContext } from "../types.ts";
import type { C4, Element } from "./parse.ts";

const WIDTH = 200;
const PAD = 14;
const HEAD = 22;
const GAP = 4;

/** Greedy word wrap to `max` px; a word longer than `max` keeps its own line. */
const wrap = (
	measure: TextMeasure["Service"],
	text: string,
	size: FontSize,
	max: number,
	bold = false,
) =>
	text.split("\n").flatMap((para) => {
		const lines: string[] = [];
		let line = "";
		for (const word of para.split(/\s+/).filter(Boolean)) {
			const next = line ? `${line} ${word}` : word;
			if (line && measure.width(next, size, bold) > max) {
				lines.push(line);
				line = word;
			} else line = next;
		}
		lines.push(line);
		return lines;
	});

const typeLine = (e: Element) => {
	const name = e.kind[0]!.toUpperCase() + e.kind.slice(1);
	const ext = e.external ? `External ${name.toLowerCase()}` : name;
	return `[${e.technology ? `${ext}: ${e.technology}` : ext}]`;
};

const outline = (e: Element, b: Box) => {
	const { x, y, width: w, height: h } = b;
	if (e.variant === "db") {
		const ry = 8;
		return (
			el("path", {
				class: "diagram-c4-shape",
				d: `M${num(x)} ${num(y + ry)}A${num(w / 2)} ${ry} 0 0 1 ${num(x + w)} ${num(y + ry)}V${num(y + h - ry)}A${num(w / 2)} ${ry} 0 0 1 ${num(x)} ${num(y + h - ry)}Z`,
			}) +
			el("path", {
				class: "diagram-c4-rim",
				d: `M${num(x)} ${num(y + ry)}A${num(w / 2)} ${ry} 0 0 0 ${num(x + w)} ${num(y + ry)}`,
			})
		);
	}
	if (e.variant === "queue") {
		const rx = 8;
		return (
			el("path", {
				class: "diagram-c4-shape",
				d: `M${num(x + rx)} ${num(y)}H${num(x + w - rx)}A${rx} ${num(h / 2)} 0 0 1 ${num(x + w - rx)} ${num(y + h)}H${num(x + rx)}A${rx} ${num(h / 2)} 0 0 1 ${num(x + rx)} ${num(y)}Z`,
			}) +
			el("path", {
				class: "diagram-c4-rim",
				d: `M${num(x + w - rx)} ${num(y)}A${rx} ${num(h / 2)} 0 0 0 ${num(x + w - rx)} ${num(y + h)}`,
			})
		);
	}
	return el("rect", {
		class: `diagram-c4-shape${e.kind === "person" ? " diagram-c4-person-box" : ""}`,
		x,
		y,
		width: w,
		height: h,
	});
};

/** C4 elements as labelled boxes laid out top to bottom, boundaries as dashed clusters. */
export const draw = Effect.fn("c4.draw")(function* (model: C4, ctx: DrawContext) {
	const measure = yield* TextMeasure;
	const lineL = FontSize.label * LINE_HEIGHT;
	const lineS = FontSize.small * LINE_HEIGHT;
	const textMax = WIDTH - 2 * PAD;

	const blocks = new Map(
		model.elements.map((e) => {
			const name = wrap(measure, e.label, FontSize.label, textMax, true);
			const desc = e.description ? wrap(measure, e.description, FontSize.small, textMax) : [];
			const top = PAD + (e.kind === "person" ? HEAD : 0) + (e.variant === "db" ? 10 : 0);
			const height =
				top +
				name.length * lineL +
				GAP +
				lineS +
				(desc.length ? GAP * 2 + desc.length * lineS : 0) +
				PAD;
			return [e.alias, { e, name, desc, top, height }] as const;
		}),
	);
	const relText = model.rels.map((r) => {
		const head = r.index ? `${r.index}. ${r.label}` : r.label;
		const lines = [
			...wrap(measure, head, FontSize.small, 160),
			...(r.technology ? [`[${r.technology}]`] : []),
		];
		const width = Math.max(0, ...lines.map((l) => measure.width(l, FontSize.small)));
		return { lines: lines.filter(Boolean), width, height: lines.filter(Boolean).length * lineS };
	});

	const layout = layoutGraph({
		edgeStyle: ctx.edgeStyle,
		direction: "TB",
		nodeGap: 48,
		rankGap: 64,
		nodes: model.elements.map((e) => ({
			id: e.alias,
			width: WIDTH,
			height: blocks.get(e.alias)!.height,
			parent: e.parent,
		})),
		clusters: model.boundaries.map((b) => ({
			id: b.alias,
			parent: b.parent,
			title: {
				width: measure.width(b.label, FontSize.label, true),
				height: lineL + (b.type ? lineS : 0) + 8,
			},
		})),
		edges: model.rels.map((r, i) => ({
			id: `r${i}`,
			from: r.direction === "back" ? r.to : r.from,
			to: r.direction === "back" ? r.from : r.to,
			label: relText[i]!.lines.length
				? { width: relText[i]!.width + 8, height: relText[i]!.height + 4 }
				: undefined,
		})),
	});

	const boundaries = model.boundaries.map((b) => {
		const box = layout.clusters.get(b.alias)!;
		return el(
			"g",
			{ class: `diagram-c4-boundary diagram-c4-boundary-${b.kind}` },
			el("rect", { class: "diagram-c4-boundary-box", ...box }),
			textBlock(
				b.label,
				{ x: box.x + 12, y: box.y + 10 + lineL / 2 },
				FontSize.label,
				"diagram-c4-boundary-title",
				"start",
			),
			b.type
				? textBlock(
						`[${b.type}]`,
						{ x: box.x + 12, y: box.y + 10 + lineL + lineS / 2 },
						FontSize.small,
						"diagram-c4-type",
						"start",
					)
				: "",
		);
	});

	const rels = model.rels.map((r, i) => {
		const route = layout.edges.get(`r${i}`)!;
		const text = relText[i]!;
		const arrow = `url(#${ctx.id}-arrow)`;
		const path = el("path", {
			class: "diagram-edge diagram-c4-rel",
			d: edgeLine(route.points, ctx.edgeStyle),
			"marker-end": arrow,
			"marker-start": r.direction === "both" ? arrow : undefined,
		});
		if (!text.lines.length || !route.label) return path;
		const at = route.label;
		return el(
			"g",
			{ class: "diagram-edge-group" },
			path,
			el("rect", {
				class: "diagram-edge-label-box",
				x: at.x - text.width / 2 - 4,
				y: at.y - text.height / 2 - 2,
				width: text.width + 8,
				height: text.height + 4,
			}),
			textBlock(text.lines.join("\n"), at, FontSize.small, "diagram-edge-label"),
		);
	});

	const nodes = model.elements.map((e) => {
		const box = layout.nodes.get(e.alias)!;
		const { name, desc, top } = blocks.get(e.alias)!;
		const cx = box.x + box.width / 2;
		let y = box.y + top;
		const nameSvg = textBlock(
			name.join("\n"),
			{ x: cx, y: y + (name.length * lineL) / 2 },
			FontSize.label,
			"diagram-c4-name",
		);
		y += name.length * lineL + GAP;
		const typeSvg = textBlock(
			typeLine(e),
			{ x: cx, y: y + lineS / 2 },
			FontSize.small,
			"diagram-c4-type",
		);
		y += lineS + GAP * 2;
		const descSvg = desc.length
			? textBlock(
					desc.join("\n"),
					{ x: cx, y: y + (desc.length * lineS) / 2 },
					FontSize.small,
					"diagram-c4-desc",
				)
			: "";
		const head =
			e.kind === "person"
				? el("circle", { class: "diagram-c4-head", cx, cy: box.y + PAD + 6, r: 9 })
				: "";
		return el(
			"g",
			{
				class: `diagram-c4-element diagram-c4-${e.kind}${e.external ? " diagram-c4-external" : ""}`,
			},
			outline(e, box),
			head,
			nameSvg,
			typeSvg,
			descSvg,
		);
	});

	return frame({
		type: "c4",
		title: model.title,
		width: layout.width,
		height: layout.height,
		defs: markers(ctx.id),
		body: [...boundaries, ...rels, ...nodes].join(""),
	});
});
