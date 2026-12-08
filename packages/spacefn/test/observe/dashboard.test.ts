// The dashboard's reports: each row read once, into the series it belongs to.
import { describe, expect, it } from "@effect/vitest";

import { seriesOf } from "../../src/observe/dashboard.ts";
import { metricRow } from "./store-contract.ts";

describe("metric series", () => {
	it("keeps a series per set of attributes, its points in time order", () => {
		const rows = [
			metricRow("shops", { time: 3, value: 30, attributes: { route: "/b" } }),
			metricRow("shops", { time: 2, value: 2, attributes: { status: 200, route: "/a" } }),
			metricRow("shops", { time: 1, value: 1, attributes: { route: "/a", status: 200 } }),
			metricRow("shops", { time: 1, value: 10, attributes: { route: "/b" } }),
			metricRow("admin", { time: 1, value: 7, attributes: { route: "/b" } }),
		];
		expect(
			seriesOf(rows).map((s) => [s.app, s.labels, s.points.map((p) => p.value), s.last]),
		).toEqual([
			["shops", "route=/a, status=200", [1, 2], 2],
			["shops", "route=/b", [10, 30], 30],
			["admin", "route=/b", [7], 7],
		]);
	});

	it("reads a histogram as its mean", () => {
		const [series] = seriesOf([metricRow("shops", { kind: "histogram", value: 30, count: 3 })]);
		expect(series!.last).toBe(10);
	});
});
