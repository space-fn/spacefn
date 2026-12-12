import type { Box, Point } from "../svg.ts";

const EPS = 0.5;
/** Cross runs closer than this across the rank axis count as overlapping. */
const CLEARANCE = 8;

interface Route {
	points: Point[];
	label?: Point;
}

/** One run across the rank axis, between two runs along it. */
interface Run {
	readonly route: Route;
	/** Index of the run's first point in the route. */
	readonly i: number;
	readonly a: number;
	/** The rank-axis room between the runs before and after it. */
	readonly lo: number;
	readonly hi: number;
	/** Where it comes from on the side nearer the start of the rank axis, and where it goes. */
	readonly s: number;
	readonly e: number;
	track: number;
}

/**
 * Gives cross runs that would lie on one line their own lanes in the gap between ranks,
 * so edges fanning out of or into a box don't share a line. Lanes are ordered so the runs
 * along the rank axis don't cross them: runs heading toward lower `c` take lanes from the
 * top in order of where they come from, runs heading toward higher `c` the mirror of that.
 * Labels on a moved run move with it.
 */
export const separateRuns = (
	routes: ReadonlyArray<Route>,
	boxes: ReadonlyArray<Box>,
	vertical: boolean,
): void => {
	const A = vertical ? "y" : "x";
	const C = vertical ? "x" : "y";
	const runs: Run[] = [];
	for (const route of routes) {
		const p = route.points;
		for (let i = 1; i + 2 < p.length; i++) {
			const [prev, from, to, next] = [p[i - 1]!, p[i]!, p[i + 1]!, p[i + 2]!];
			if (Math.abs(from[A] - to[A]) > EPS || Math.abs(from[C] - to[C]) < EPS) continue;
			if (Math.abs(prev[C] - from[C]) > EPS || Math.abs(next[C] - to[C]) > EPS) continue;
			const down = next[A] > prev[A];
			runs.push({
				route,
				i,
				a: from[A],
				lo: Math.min(prev[A], next[A]),
				hi: Math.max(prev[A], next[A]),
				s: down ? from[C] : to[C],
				e: down ? to[C] : from[C],
				track: 0,
			});
		}
	}

	// The free bands between rows of boxes along the rank axis; each run sits in one.
	const rows = boxes
		.map((b) => (vertical ? [b.y, b.y + b.height] : [b.x, b.x + b.width]) as [number, number])
		.sort((p, q) => p[0] - q[0]);
	const merged: Array<[number, number]> = [];
	for (const [lo, hi] of rows) {
		const last = merged.at(-1);
		if (last && lo <= last[1]) last[1] = Math.max(last[1], hi);
		else merged.push([lo, hi]);
	}
	const free = merged.slice(1).map(([lo], i) => [merged[i]![1], lo] as const);

	const gaps = new Map<number, { lo: number; hi: number; runs: Run[] }>();
	for (const r of runs) {
		const at = free.findIndex(([lo, hi]) => r.a > lo + EPS && r.a < hi - EPS);
		if (at < 0) continue;
		const lo = Math.max(free[at]![0], r.lo);
		const hi = Math.min(free[at]![1], r.hi);
		const gap = gaps.get(at);
		if (gap) {
			gap.lo = Math.max(gap.lo, lo);
			gap.hi = Math.min(gap.hi, hi);
			gap.runs.push(r);
		} else gaps.set(at, { lo, hi, runs: [r] });
	}

	const span = (r: Run) => [Math.min(r.s, r.e), Math.max(r.s, r.e)] as const;
	const overlaps = (p: Run, q: Run) => {
		const [p0, p1] = span(p);
		const [q0, q1] = span(q);
		return p0 < q1 + CLEARANCE && q0 < p1 + CLEARANCE;
	};
	for (const gap of gaps.values()) {
		const back = gap.runs.filter((r) => r.e < r.s).sort((p, q) => p.s - q.s || p.e - q.e);
		const ahead = gap.runs.filter((r) => r.e > r.s).sort((p, q) => q.s - p.s || q.e - p.e);
		const placed: Run[] = [];
		for (const r of [...back, ...ahead]) {
			r.track = Math.max(-1, ...placed.filter((q) => overlaps(q, r)).map((q) => q.track)) + 1;
			placed.push(r);
		}
		const lanes = Math.max(...placed.map((r) => r.track)) + 1;
		if (lanes < 2) continue;

		const { lo, hi } = gap;
		if (hi - lo < EPS) continue;

		for (const r of placed) {
			const a = lo + ((hi - lo) * (r.track + 1)) / (lanes + 1);
			const [from, to] = [r.route.points[r.i]!, r.route.points[r.i + 1]!];
			const label = r.route.label;
			if (
				label &&
				Math.abs(label[A] - r.a) < EPS &&
				label[C] >= Math.min(from[C], to[C]) - EPS &&
				label[C] <= Math.max(from[C], to[C]) + EPS
			)
				r.route.label = { ...label, [A]: a } as Point;
			r.route.points[r.i] = { ...from, [A]: a } as Point;
			r.route.points[r.i + 1] = { ...to, [A]: a } as Point;
		}
	}
};
