import dagre from "@dagrejs/dagre";

import type { Box, EdgeStyle, Point } from "../svg.ts";
import { separateRuns } from "./channels.ts";
import { orthogonal, type Ports, runsDown } from "./orthogonal.ts";

export type Direction = "TB" | "BT" | "LR" | "RL";

export interface GraphNode {
	readonly id: string;
	readonly width: number;
	readonly height: number;
	/** The cluster the node sits in. */
	readonly parent?: string | undefined;
}

export interface GraphCluster {
	readonly id: string;
	readonly parent?: string | undefined;
	/** Room for the cluster's title above its contents. */
	readonly title: { readonly width: number; readonly height: number };
}

export interface GraphEdge {
	readonly id: string;
	readonly from: string;
	readonly to: string;
	readonly label?: { readonly width: number; readonly height: number } | undefined;
	/** How many ranks the edge spans at least. */
	readonly minlen?: number;
}

export interface GraphInput {
	readonly direction: Direction;
	readonly nodes: ReadonlyArray<GraphNode>;
	readonly clusters?: ReadonlyArray<GraphCluster>;
	readonly edges: ReadonlyArray<GraphEdge>;
	readonly nodeGap?: number;
	readonly rankGap?: number;
	/** Smoothstep routes become horizontal and vertical runs; bezier keeps dagre's waypoints. */
	readonly edgeStyle: EdgeStyle;
}

export interface GraphLayout {
	/** Each node's box, by id. */
	readonly nodes: ReadonlyMap<string, Box>;
	readonly clusters: ReadonlyMap<string, Box>;
	/** Each edge's route, end points on its nodes' boxes, and its label's centre. */
	readonly edges: ReadonlyMap<
		string,
		{ readonly points: ReadonlyArray<Point>; readonly label?: Point }
	>;
	readonly width: number;
	readonly height: number;
}

const CLUSTER_PAD = 16;

/** Lays out a layered graph with dagre. Clusters get padding and room for their title. */
export const layoutGraph = (input: GraphInput): GraphLayout => {
	const g = new dagre.graphlib.Graph({ compound: true, multigraph: true });
	g.setGraph({
		rankdir: input.direction,
		nodesep: input.nodeGap ?? 40,
		ranksep: input.rankGap ?? 50,
		edgesep: 20,
		marginx: 0,
		marginy: 0,
	});
	g.setDefaultEdgeLabel(() => ({}));
	const clusters = input.clusters ?? [];
	for (const c of clusters) g.setNode(c.id, { width: 0, height: 0 });
	for (const c of clusters) if (c.parent) g.setParent(c.id, c.parent);
	for (const n of input.nodes) {
		g.setNode(n.id, { width: n.width, height: n.height });
		if (n.parent) g.setParent(n.id, n.parent);
	}
	for (const e of input.edges) {
		g.setEdge(
			{ v: e.from, w: e.to, name: e.id },
			{
				minlen: e.minlen ?? 1,
				width: e.label?.width ?? 0,
				height: e.label?.height ?? 0,
				labelpos: "c",
			},
		);
	}
	dagre.layout(g);

	const nodes = new Map<string, Box>();
	for (const n of input.nodes) {
		const v = g.node(n.id);
		nodes.set(n.id, {
			x: v.x! - n.width / 2,
			y: v.y! - n.height / 2,
			width: n.width,
			height: n.height,
		});
	}
	const edges = new Map<string, { points: Point[]; label?: Point }>();
	for (const e of input.edges) {
		const v = g.edge({ v: e.from, w: e.to, name: e.id });
		const points: Point[] = (v.points ?? []).map((p: Point) => ({ x: p.x, y: p.y }));
		edges.set(
			e.id,
			e.label && v.x !== undefined ? { points, label: { x: v.x, y: v.y! } } : { points },
		);
	}

	// Clusters: dagre's box around their members, grown to fit the title above them.
	const boxes = new Map<string, Box>();
	for (const c of clusters) {
		const v = g.node(c.id);
		const width = Math.max(v.width ?? 0, c.title.width + 2 * CLUSTER_PAD);
		const height = (v.height ?? 0) + c.title.height;
		boxes.set(c.id, {
			x: (v.x ?? 0) - width / 2,
			y: (v.y ?? 0) - (v.height ?? 0) / 2 - c.title.height,
			width,
			height,
		});
	}

	if (input.edgeStyle === "smoothstep") {
		const vertical = input.direction === "TB" || input.direction === "BT";
		const box = (id: string) => nodes.get(id) ?? boxes.get(id);
		const ports = spreadPorts(input.edges, box, vertical, edges);
		for (const e of input.edges) {
			const from = box(e.from);
			const to = box(e.to);
			const route = edges.get(e.id)!;
			if (!from || !to) continue;
			const r = orthogonal(route.points, from, to, vertical, route.label, ports.get(e.id));
			edges.set(
				e.id,
				r.label ? { points: [...r.points], label: r.label } : { points: [...r.points] },
			);
		}
		separateRuns([...edges.values()], [...nodes.values()], vertical);
	}

	return normalize(nodes, boxes, edges);
};

/**
 * Spreads the ends that share one side of a box evenly along it, ordered by where each
 * edge heads next (dagre's nearest waypoint, else the other box), so their end markers
 * don't land on top of each other and the edges don't cross on the way out.
 */
const spreadPorts = (
	edges: ReadonlyArray<GraphEdge>,
	box: (id: string) => Box | undefined,
	vertical: boolean,
	routes: ReadonlyMap<string, { readonly points: ReadonlyArray<Point> }>,
): Map<string, Ports> => {
	const mid = (b: Box) => (vertical ? b.x + b.width / 2 : b.y + b.height / 2);
	const across = (p: Point) => (vertical ? p.x : p.y);
	const sides = new Map<string, Array<{ edge: string; end: "start" | "end"; other: number }>>();
	for (const e of edges) {
		const from = box(e.from);
		const to = box(e.to);
		if (!from || !to) continue;
		const down = runsDown(from, to, vertical);
		if (down === undefined) continue;
		const add = (id: string, side: boolean, end: "start" | "end", other: number) => {
			const key = `${id}:${side}`;
			sides.set(key, [...(sides.get(key) ?? []), { edge: e.id, end, other }]);
		};
		const pts = routes.get(e.id)?.points ?? [];
		const inner = pts.length > 3;
		add(e.from, down, "start", inner ? across(pts[1]!) : mid(to));
		add(e.to, !down, "end", inner ? across(pts.at(-2)!) : mid(from));
	}
	const ports = new Map<string, { start?: number; end?: number }>();
	for (const [key, ends] of sides) {
		if (ends.length < 2) continue;
		const b = box(key.slice(0, key.lastIndexOf(":")))!;
		const [lo, size] = vertical ? [b.x, b.width] : [b.y, b.height];
		// Keep the spread within the side's middle, clear of rounded corners.
		const inset = size * 0.15;
		const step = (size - 2 * inset) / (ends.length + 1);
		[...ends]
			.sort((p, q) => p.other - q.other)
			.forEach((p, i) => {
				const port = ports.get(p.edge) ?? {};
				port[p.end] = lo + inset + step * (i + 1);
				ports.set(p.edge, port);
			});
	}
	// An end alone on its side lines up with a spread end when it can, so the edge runs straight.
	for (const e of edges) {
		const port = ports.get(e.id);
		if (!port || (port.start === undefined) === (port.end === undefined)) continue;
		const b = box(port.start === undefined ? e.from : e.to);
		const c = port.start ?? port.end!;
		if (!b) continue;
		const [lo, size] = vertical ? [b.x, b.width] : [b.y, b.height];
		if (c >= lo + size * 0.15 && c <= lo + size * 0.85) {
			if (port.start === undefined) port.start = c;
			else port.end = c;
		}
	}
	return ports;
};

/** Shifts everything so the drawing starts at 0,0 and reports its size. */
const normalize = (
	nodes: Map<string, Box>,
	clusters: Map<string, Box>,
	edges: Map<string, { points: Point[]; label?: Point }>,
): GraphLayout => {
	const all = [...nodes.values(), ...clusters.values()];
	const pts = [...edges.values()].flatMap((e) => e.points);
	const minX = Math.min(...all.map((b) => b.x), ...pts.map((p) => p.x));
	const minY = Math.min(...all.map((b) => b.y), ...pts.map((p) => p.y));
	const maxX = Math.max(...all.map((b) => b.x + b.width), ...pts.map((p) => p.x));
	const maxY = Math.max(...all.map((b) => b.y + b.height), ...pts.map((p) => p.y));
	const shiftBox = (b: Box): Box => ({ ...b, x: b.x - minX, y: b.y - minY });
	const shift = (p: Point): Point => ({ x: p.x - minX, y: p.y - minY });
	return {
		nodes: new Map([...nodes].map(([k, b]) => [k, shiftBox(b)])),
		clusters: new Map([...clusters].map(([k, b]) => [k, shiftBox(b)])),
		edges: new Map(
			[...edges].map(([k, e]) => [
				k,
				e.label
					? { points: e.points.map(shift), label: shift(e.label) }
					: { points: e.points.map(shift) },
			]),
		),
		width: all.length ? maxX - minX : 0,
		height: all.length ? maxY - minY : 0,
	};
};
