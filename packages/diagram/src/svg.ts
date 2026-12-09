/** A tiny SVG string builder. Every visual property comes from CSS classes, never from inline colours. */

export type Attrs = Readonly<Record<string, string | number | undefined | false>>;

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };

/** Escapes text for use in markup or an attribute. */
export const escape = (text: string) => text.replace(/[&<>"]/g, (ch) => ESCAPES[ch]!);

/** Rounds to two decimals so output stays short and stable. */
export const num = (n: number) => String(Math.round(n * 100) / 100);

const attrs = (a: Attrs) => {
	let out = "";
	for (const [key, value] of Object.entries(a)) {
		if (value === undefined || value === false) continue;
		out += ` ${key}="${typeof value === "number" ? num(value) : escape(value)}"`;
	}
	return out;
};

/** An element with already-built children. */
export const el = (tag: string, a: Attrs = {}, ...children: ReadonlyArray<string>) =>
	children.length ? `<${tag}${attrs(a)}>${children.join("")}</${tag}>` : `<${tag}${attrs(a)}/>`;

export interface Point {
	readonly x: number;
	readonly y: number;
}

export interface Box {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

/** A rectangle path with rounded corners, for shapes that must be paths (clipping, outlines). */
export const roundedRect = ({ x, y, width: w, height: h }: Box, r: number) => {
	const q = Math.max(0, Math.min(r, w / 2, h / 2));
	return `M${num(x + q)} ${num(y)}H${num(x + w - q)}Q${num(x + w)} ${num(y)} ${num(x + w)} ${num(y + q)}V${num(y + h - q)}Q${num(x + w)} ${num(y + h)} ${num(x + w - q)} ${num(y + h)}H${num(x + q)}Q${num(x)} ${num(y + h)} ${num(x)} ${num(y + h - q)}V${num(y + q)}Q${num(x)} ${num(y)} ${num(x + q)} ${num(y)}Z`;
};

/** A polygon path through points. */
export const polygon = (points: ReadonlyArray<Point>) =>
	`M${points.map((p) => `${num(p.x)} ${num(p.y)}`).join("L")}Z`;

/** A smooth path through points (a uniform B-spline that starts and ends on the end points), as edges are drawn. */
export const curve = (points: ReadonlyArray<Point>) => {
	if (points.length < 3) return `M${points.map((p) => `${num(p.x)} ${num(p.y)}`).join("L")}`;
	const p = points;
	let d = `M${num(p[0]!.x)} ${num(p[0]!.y)}`;
	// d3's curveBasis.
	let [x0, y0, x1, y1] = [p[0]!.x, p[0]!.y, p[0]!.x, p[0]!.y];
	const bezier = (x: number, y: number) => {
		d += `C${num((2 * x0 + x1) / 3)} ${num((2 * y0 + y1) / 3)} ${num((x0 + 2 * x1) / 3)} ${num((y0 + 2 * y1) / 3)} ${num((x0 + 4 * x1 + x) / 6)} ${num((y0 + 4 * y1 + y) / 6)}`;
	};
	for (let i = 1; i < p.length; i++) {
		const { x, y } = p[i]!;
		if (i === 1) {
			d += `L${num((5 * x0 + x) / 6)} ${num((5 * y0 + y) / 6)}`;
		} else bezier(x, y);
		[x0, x1, y0, y1] = [x1, x, y1, y];
	}
	bezier(x1, y1);
	d += `L${num(x1)} ${num(y1)}`;
	return d;
};

/**
 * Text centred on a point, one `tspan` per line. `anchor` picks horizontal alignment;
 * the block is always centred vertically on `y`.
 */
export const textBlock = (
	text: string,
	at: Point,
	size: number,
	className: string,
	anchor: "start" | "middle" | "end" = "middle",
	lineHeight = 1.4,
) => {
	const lines = text.split("\n");
	const top = at.y - ((lines.length - 1) * size * lineHeight) / 2;
	return el(
		"text",
		{ class: className, x: at.x, y: top, "text-anchor": anchor, "dominant-baseline": "central" },
		...lines.map((line, i) =>
			el("tspan", { x: at.x, dy: i === 0 ? undefined : size * lineHeight }, escape(line) || " "),
		),
	);
};
