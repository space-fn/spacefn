import { el, type Node } from "../../core/node.ts";

export interface SparklineOptions {
	/** The points, oldest first. */
	readonly values: ReadonlyArray<number>;
	/** What it shows, for screen readers; left out, it's decoration. */
	readonly label?: string;
	/** A line, a line with the area under it filled, or bars. */
	readonly type?: "line" | "area" | "bar";
}

const W = 100;
const H = 32;
const round = (n: number) => Math.round(n * 100) / 100;

/** The points scaled into the sparkline's box, lowest at the bottom. */
export const sparkPoints = (values: ReadonlyArray<number>) => {
	const lo = Math.min(...values);
	const span = Math.max(...values) - lo || 1;
	const step = values.length > 1 ? W / (values.length - 1) : 0;
	return values.map(
		(v, i) => [round(i * step), round(H - 2 - ((v - lo) / span) * (H - 4))] as const,
	);
};

/** A small chart without axes, for a trend at a glance: in a stat card or a table cell. */
export const sparklineNode = (o: SparklineOptions): Node => {
	const type = o.type ?? "line";
	const points = sparkPoints(o.values);
	const line = points.length ? `M${points.map(([x, y]) => `${x},${y}`).join("L")}` : "";
	const band = W / Math.max(1, o.values.length);
	const lo = Math.min(0, ...o.values);
	const span = Math.max(...o.values, 0) - lo || 1;
	return el(
		"svg",
		{
			class: "ui-sparkline",
			"data-type": type,
			viewBox: `0 0 ${W} ${H}`,
			preserveAspectRatio: "none",
			role: o.label ? "img" : undefined,
			"aria-label": o.label,
			"aria-hidden": o.label ? undefined : "true",
		},
		type === "bar"
			? o.values.map((v, i) => {
					const height = round(Math.max(1, ((v - lo) / span) * H));
					return el("rect", {
						x: round(band * i + band * 0.15),
						y: round(H - height),
						width: round(band * 0.7),
						height,
						rx: 1,
					});
				})
			: [
					type === "area" && line
						? el("path", { class: "ui-sparkline-area", d: `${line}L${W},${H}L0,${H}Z` })
						: undefined,
					el("path", { class: "ui-sparkline-line", d: line }),
				],
	);
};
