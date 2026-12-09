import type { Box, Point } from "../svg.ts";

/** Coordinates along the layout's rank axis (`a`) and across it (`c`). */
interface Axial {
	readonly a: number;
	readonly c: number;
}

const EPS = 0.5;

/**
 * Whether an edge runs down the rank axis (`true`), up it (`false`), or sideways
 * between boxes that overlap along it (`undefined`, so its route is left to dagre).
 */
export const runsDown = (from: Box, to: Box, vertical: boolean): boolean | undefined => {
	const [sLo, sHi, tLo, tHi] = vertical
		? [from.y, from.y + from.height, to.y, to.y + to.height]
		: [from.x, from.x + from.width, to.x, to.x + to.width];
	if (from === to || (sHi > tLo - EPS && tHi > sLo - EPS)) return undefined;
	return tLo >= sHi;
};

/** Where an edge leaves and enters its boxes across the rank axis; the side's middle when omitted. */
export interface Ports {
	readonly start?: number | undefined;
	readonly end?: number | undefined;
}

/**
 * Turns a dagre route into horizontal and vertical runs for smoothstep edges.
 * The ends leave and enter the middle of the box sides that face each other along the
 * rank axis; turns fall halfway between waypoints. A labelled one-rank edge turns at its
 * label's rank so the label stays on the line. Routes that leave a box sideways (both ends
 * on one rank) or loop back to their own box keep dagre's points.
 */
export const orthogonal = (
	points: ReadonlyArray<Point>,
	from: Box,
	to: Box,
	vertical: boolean,
	label: Point | undefined,
	ports: Ports = {},
): { points: ReadonlyArray<Point>; label: Point | undefined } => {
	if (points.length < 2 || from === to) return { points, label };
	const toAxial = (p: Point): Axial => (vertical ? { a: p.y, c: p.x } : { a: p.x, c: p.y });
	const toPoint = (p: Axial): Point => (vertical ? { x: p.c, y: p.a } : { x: p.a, y: p.c });
	const span = (b: Box) =>
		vertical
			? { lo: b.y, hi: b.y + b.height, mid: b.x + b.width / 2 }
			: { lo: b.x, hi: b.x + b.width, mid: b.y + b.height / 2 };

	const pts = points.map(toAxial);
	const s = span(from);
	const t = span(to);
	// The end boxes overlap along the rank axis: the edge runs sideways, so keep dagre's route.
	if (s.hi > t.lo - EPS && t.hi > s.lo - EPS) return { points, label };
	const down = t.lo >= s.hi;
	const start: Axial = { a: down ? s.hi : s.lo, c: ports.start ?? s.mid };
	const end: Axial = { a: down ? t.lo : t.hi, c: ports.end ?? t.mid };
	const inner = pts.slice(1, -1);

	if (inner.length <= 1) {
		// One rank: a single cross run, at the label's rank when there is a label.
		const at = label && inner[0] ? inner[0].a : (start.a + end.a) / 2;
		const route = tidy([start, { a: at, c: start.c }, { a: at, c: end.c }, end]);
		const moved =
			label &&
			toPoint({
				a: at,
				c: Math.min(Math.max(toAxial(label).c, Math.min(start.c, end.c)), Math.max(start.c, end.c)),
			});
		return { points: route.map(toPoint), label: moved };
	}

	const route: Axial[] = [start];
	for (const q of [...inner, end]) {
		const p = route.at(-1)!;
		if (Math.abs(p.c - q.c) > EPS) {
			const mid = (p.a + q.a) / 2;
			route.push({ a: mid, c: p.c }, { a: mid, c: q.c });
		}
		route.push(q);
	}
	return { points: tidy(route).map(toPoint), label };
};

/** Drops repeated points and points in the middle of a straight run. */
const tidy = (route: ReadonlyArray<Axial>): Axial[] => {
	const out: Axial[] = [];
	for (const p of route) {
		const last = out.at(-1);
		if (last && Math.abs(last.a - p.a) < EPS && Math.abs(last.c - p.c) < EPS) continue;
		const prev = out.at(-2);
		if (
			prev &&
			last &&
			((Math.abs(prev.a - last.a) < EPS && Math.abs(last.a - p.a) < EPS) ||
				(Math.abs(prev.c - last.c) < EPS && Math.abs(last.c - p.c) < EPS))
		)
			out[out.length - 1] = p;
		else out.push(p);
	}
	return out;
};
