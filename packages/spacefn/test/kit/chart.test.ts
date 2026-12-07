import { describe, expect, it } from "vitest";

import { stackTotals } from "../../src/kit/components/chart/chart.ts";
import { pieAngles } from "../../src/kit/components/chart/pie.ts";
import { radialShare } from "../../src/kit/components/chart/radial.ts";
import { chart, pieChart, radialChart } from "../../src/kit/html.ts";

const SERIES = [
	{ name: "Online", values: [30, 40] },
	{ name: "In store", values: [20, 40] },
];

describe("a bar chart", () => {
	it("scales stacked bars to the tallest stack", () => {
		expect(stackTotals(["Jan", "Feb"], SERIES)).toEqual([50, 80]);
		const o = { type: "bar", label: "Orders", categories: ["Jan", "Feb"], series: SERIES } as const;
		expect(chart({ ...o, stacked: true }).toString()).toContain(">75<");
		expect(chart(o).toString()).not.toContain(">75<");
	});

	it("lets the legend hide a series, unless the bars are stacked", () => {
		const o = { type: "bar", label: "Orders", categories: ["Jan", "Feb"], series: SERIES } as const;
		expect(chart(o).toString()).toContain('aria-pressed="true"');
		expect(chart({ ...o, stacked: true }).toString()).not.toContain("aria-pressed");
	});

	it("gives each category a band the tooltip reads its table row for", () => {
		const out = chart({
			type: "line",
			label: "Orders",
			categories: ["Jan", "Feb"],
			series: SERIES,
		});
		expect(out.toString().match(/class="ui-chart-hit"/g)).toHaveLength(2);
		expect(out.toString()).toContain('class="ui-chart-tooltip" aria-hidden="true" hidden');
	});
});

describe("a pie chart", () => {
	it("splits the circle by each value's share", () => {
		const [a, b] = pieAngles([1, 3]);
		expect(a).toEqual([0, Math.PI / 2]);
		expect(b![0]).toBe(Math.PI / 2);
		expect(b![1]).toBeCloseTo(Math.PI * 2, 3);
	});

	it("skips empty slices and shows each share", () => {
		const out = pieChart({
			label: "Browsers",
			slices: [
				{ name: "Chrome", value: 3 },
				{ name: "Edge", value: 0 },
				{ name: "Safari", value: 1 },
			],
		}).toString();
		expect(out.match(/ui-chart-slice/g)).toHaveLength(2);
		expect(out).toContain(">75%<");
		expect(out).not.toContain("ui-chart-center");
	});

	it("shows the total in a donut's middle", () => {
		const out = pieChart({
			label: "Browsers",
			slices: [{ name: "Chrome", value: 1200 }],
			donut: true,
		}).toString();
		expect(out).toContain('data-type="donut"');
		expect(out).toMatch(/ui-chart-center[^>]*>1,200</);
	});
});

describe("a radial chart", () => {
	it("fills each ring to its share, at most full", () => {
		expect(radialShare(5, 10)).toBe(0.5);
		expect(radialShare(15, 10)).toBe(1);
		expect(radialShare(5, 0)).toBe(0);
	});

	it("shows a gauge's first value in its middle", () => {
		const out = radialChart({
			label: "Score",
			items: [{ name: "Score", value: 72 }],
			max: 100,
			gauge: true,
			format: (n) => `${n}%`,
		}).toString();
		expect(out).toContain('data-type="gauge"');
		expect(out).toMatch(/ui-chart-center[^>]*>72%</);
	});
});
