import { FontSize, measureLines, type TextMeasure } from "./measure.ts";
import { type Box, type EdgeStyle, edgeLine, el, type Point, textBlock } from "./svg.ts";

/** An edge's path; `start` and `end` are marker ids. */
export const edgePath = (
	points: ReadonlyArray<Point>,
	style: EdgeStyle,
	className: string,
	start?: string,
	end?: string,
) =>
	el("path", {
		class: `diagram-edge ${className}`.trim(),
		d: edgeLine(points, style),
		"marker-start": start ? `url(#${start})` : undefined,
		"marker-end": end ? `url(#${end})` : undefined,
	});

/** The room an edge label needs in the layout. */
export const labelSize = (measure: TextMeasure["Service"], text: string) => {
	const s = measureLines(measure, text, FontSize.small);
	return { width: s.width + 8, height: s.height + 4 };
};

/** A label on an edge, on a small plate so the line doesn't run through it. */
export const edgeLabel = (text: string, at: Point, size: { width: number; height: number }) =>
	el("rect", {
		class: "diagram-edge-label-box",
		x: at.x - size.width / 2,
		y: at.y - size.height / 2,
		width: size.width,
		height: size.height,
	}) + textBlock(text, at, FontSize.small, "diagram-edge-label");

/** A small label beside one end of an edge, such as a multiplicity. */
export const endLabel = (points: ReadonlyArray<Point>, atEnd: boolean, text: string) => {
	if (points.length < 2 || !text) return "";
	const [tip, next] = atEnd ? [points.at(-1)!, points.at(-2)!] : [points[0]!, points[1]!];
	const len = Math.hypot(next.x - tip.x, next.y - tip.y) || 1;
	const ux = (next.x - tip.x) / len;
	const uy = (next.y - tip.y) / len;
	return textBlock(
		text,
		{ x: tip.x + ux * 20 - uy * 12, y: tip.y + uy * 20 + ux * 12 },
		FontSize.small,
		"diagram-end-label",
	);
};

/** The point where a line from a box's centre toward `from` leaves its inscribed circle or diamond. */
export const clipTo = (outline: "circle" | "diamond", b: Box, from: Point): Point => {
	const c = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
	const dx = from.x - c.x;
	const dy = from.y - c.y;
	if (dx === 0 && dy === 0) return c;
	if (outline === "circle") {
		const len = Math.hypot(dx, dy);
		return { x: c.x + (dx / len) * (b.width / 2), y: c.y + (dy / len) * (b.width / 2) };
	}
	const t = 1 / (Math.abs(dx) / (b.width / 2) + Math.abs(dy) / (b.height / 2));
	return { x: c.x + dx * t, y: c.y + dy * t };
};
