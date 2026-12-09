import { el } from "./svg.ts";

/** Edge ends for class, state, ER and requirement diagrams, each drawn for the end of a path. */
export const GraphMarker = {
	arrow: "arrow",
	triangle: "triangle",
	diamond: "diamond",
	diamondOpen: "diamond-open",
	containment: "containment",
	one: "er-one",
	zeroOne: "er-zero-one",
	many: "er-many",
	zeroMany: "er-zero-many",
} as const;
export type GraphMarker = (typeof GraphMarker)[keyof typeof GraphMarker];

const marker = (
	id: string,
	kind: GraphMarker,
	size: number,
	refX: number,
	className: string,
	...body: string[]
) =>
	el(
		"marker",
		{
			id: `${id}-${kind}`,
			class: `diagram-marker ${className}`.trim(),
			viewBox: `0 0 ${size} 20`,
			refX,
			refY: 10,
			markerWidth: size,
			markerHeight: 20,
			orient: "auto-start-reverse",
			markerUnits: "userSpaceOnUse",
		},
		...body,
	);

const bar = (x: number) => `M${x} 3V17`;
const crow = "M20 3L10 10L20 17M10 10H20";

/** The marker id for a kind, in a diagram drawn with `id`. */
export const markerId = (id: string, kind: GraphMarker) => `${id}-${kind}`;

/** Definitions for the given marker kinds. */
export const graphMarkers = (id: string, kinds: ReadonlyArray<GraphMarker>) =>
	[...new Set(kinds)]
		.map((kind) => {
			switch (kind) {
				case "arrow":
					return marker(id, kind, 12, 11, "", el("path", { d: "M1 5L11 10L1 15Z" }));
				case "triangle":
					return marker(
						id,
						kind,
						18,
						17,
						"diagram-marker-open",
						el("path", { d: "M1 2L17 10L1 18Z" }),
					);
				case "diamond":
					return marker(id, kind, 22, 21, "", el("path", { d: "M1 10L11 4L21 10L11 16Z" }));
				case "diamond-open":
					return marker(
						id,
						kind,
						22,
						21,
						"diagram-marker-open",
						el("path", { d: "M1 10L11 4L21 10L11 16Z" }),
					);
				case "containment":
					return marker(
						id,
						kind,
						20,
						19,
						"diagram-marker-open",
						el("circle", { cx: 11, cy: 10, r: 7 }),
						el("path", { d: "M4 10H18M11 3V17" }),
					);
				case "er-one":
					return marker(
						id,
						kind,
						20,
						20,
						"diagram-marker-line",
						el("path", { d: `${bar(11)}${bar(15)}M0 10H20` }),
					);
				case "er-zero-one":
					return marker(
						id,
						kind,
						20,
						20,
						"diagram-marker-line",
						el("path", { d: `${bar(15)}M11 10H20` }),
						el("circle", { class: "diagram-marker-hole", cx: 7, cy: 10, r: 4 }),
					);
				case "er-many":
					return marker(
						id,
						kind,
						20,
						20,
						"diagram-marker-line",
						el("path", { d: `${crow}${bar(7)}M0 10H10` }),
					);
				case "er-zero-many":
					return marker(
						id,
						kind,
						20,
						20,
						"diagram-marker-line",
						el("path", { d: crow }),
						el("circle", { class: "diagram-marker-hole", cx: 5.5, cy: 10, r: 4 }),
					);
			}
		})
		.join("");
