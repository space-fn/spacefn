import { el, escape, num } from "./svg.ts";

const MARGIN = 8;

/** The root `<svg>`: sized to its drawing plus a margin, classed by type so diagram.css can style it. */
export const frame = (d: {
	readonly type: string;
	readonly title: string | undefined;
	readonly width: number;
	readonly height: number;
	readonly defs?: string;
	readonly body: string;
}) => {
	const titleHeight = d.title ? 32 : 0;
	const width = d.width + 2 * MARGIN;
	const height = d.height + 2 * MARGIN + titleHeight;
	return el(
		"svg",
		{
			xmlns: "http://www.w3.org/2000/svg",
			class: `diagram diagram-${d.type}`,
			viewBox: `0 0 ${num(width)} ${num(height)}`,
			width: num(width),
			role: "img",
			"aria-label": d.title,
		},
		d.defs ? el("defs", {}, d.defs) : "",
		d.title
			? el(
					"text",
					{
						class: "diagram-title",
						x: width / 2,
						y: MARGIN + 12,
						"text-anchor": "middle",
						"dominant-baseline": "central",
					},
					escape(d.title),
				)
			: "",
		el("g", { transform: `translate(${MARGIN} ${MARGIN + titleHeight})` }, d.body),
	);
};

/** Arrow, circle and cross edge ends, ids prefixed so diagrams on one page don't share them. */
export const markers = (id: string) =>
	[
		el(
			"marker",
			{
				id: `${id}-arrow`,
				class: "diagram-marker",
				viewBox: "0 0 10 10",
				refX: 9,
				refY: 5,
				markerWidth: 8,
				markerHeight: 8,
				orient: "auto-start-reverse",
				markerUnits: "userSpaceOnUse",
			},
			el("path", { d: "M0 0L10 5L0 10Z" }),
		),
		el(
			"marker",
			{
				id: `${id}-circle`,
				class: "diagram-marker",
				viewBox: "0 0 10 10",
				refX: 5,
				refY: 5,
				markerWidth: 8,
				markerHeight: 8,
				orient: "auto",
				markerUnits: "userSpaceOnUse",
			},
			el("circle", { cx: 5, cy: 5, r: 4 }),
		),
		el(
			"marker",
			{
				id: `${id}-cross`,
				class: "diagram-marker diagram-marker-cross",
				viewBox: "0 0 10 10",
				refX: 5,
				refY: 5,
				markerWidth: 9,
				markerHeight: 9,
				orient: "auto",
				markerUnits: "userSpaceOnUse",
			},
			el("path", { d: "M1 1L9 9M9 1L1 9" }),
		),
	].join("");
