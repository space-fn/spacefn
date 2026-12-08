// The dashboard's reports: each row read once, into the series it belongs to.
import { describe, expect, it } from "@effect/vitest";

import { coversFrom, seriesOf } from "../../src/observe/dashboard.ts";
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

	it("adds up a counter's instances, each at its latest, under one label", () => {
		const at = (time: number, id: string, value: number) =>
			metricRow("shops", {
				kind: "sum",
				time,
				value,
				attributes: { route: "/", "service.instance.id": id },
			});
		const series = seriesOf([at(1, "a", 5), at(2, "b", 3), at(3, "a", 7), at(3, "b", 4)]);
		expect(series.map((s) => [s.labels, s.points.map((p) => p.value)])).toEqual([
			["route=/", [5, 8, 11]],
		]);
	});

	it("reads instances' histograms as their mean together", () => {
		const at = (id: string, value: number, count: number) =>
			metricRow("shops", {
				kind: "histogram",
				value,
				count,
				attributes: { "service.instance.id": id },
			});
		expect(seriesOf([at("a", 30, 3), at("b", 10, 1)])[0]!.last).toBe(10);
	});

	it("keeps an instance's last reading when a point has none", () => {
		const at = (time: number, value: number) =>
			metricRow("shops", { kind: "sum", time, value, attributes: { "service.instance.id": "a" } });
		expect(seriesOf([at(1, 5), at(2, Number.NaN)])[0]!.points.map((p) => p.value)).toEqual([5, 5]);
	});
});

describe("a report's reach", () => {
	const times = (...list: number[]) => list.map((time) => ({ time }));

	it("covers the whole window when the rows came in under the limit", () => {
		expect(coversFrom(times(3, 2, 1), 4, (r) => r.time)).toBeNull();
	});

	it("covers only from its oldest row when the limit cut the rest", () => {
		expect(coversFrom(times(3, 2, 1), 3, (r) => r.time)).toBe(1);
	});
});
