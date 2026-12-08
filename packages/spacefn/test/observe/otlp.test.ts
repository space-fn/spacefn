// OTLP/HTTP JSON read into rows with nothing lost or invented: times, numbers and values as sent.
import { describe, expect, it } from "@effect/vitest";

import { decodeLogs, decodeMetrics, decodeTraces } from "../../src/observe/otlp.ts";

const resource = { attributes: [{ key: "service.name", value: { stringValue: "shops" } }] };

const span = (fields: Record<string, unknown>) =>
	decodeTraces({
		resourceSpans: [
			{
				resource,
				scopeSpans: [
					{
						spans: [
							{
								traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
								spanId: "00f067aa0ba902b7",
								name: "Page /",
								startTimeUnixNano: "1765000000123456789",
								endTimeUnixNano: "1765000000123457789",
								...fields,
							},
						],
					},
				],
			},
		],
	})[0]!;

const logs = (...records: Record<string, unknown>[]) =>
	decodeLogs({ resourceLogs: [{ resource, scopeLogs: [{ logRecords: records }] }] });

const gauge = (...dataPoints: Record<string, unknown>[]) =>
	decodeMetrics({
		resourceMetrics: [
			{ resource, scopeMetrics: [{ metrics: [{ name: "queue depth", gauge: { dataPoints } }] }] },
		],
	});

describe("OTLP times", () => {
	it("keeps a span's start and duration to the microsecond", () => {
		const row = span({});
		expect(row.start).toBeCloseTo(1_765_000_000_123.457, 3);
		expect(row.duration).toBeCloseTo(0.001, 9);
	});

	it("takes a log's observed time when it has no time of its own", () => {
		const [unset, zero] = logs(
			{ observedTimeUnixNano: "2000000", body: { stringValue: "unset" } },
			{ timeUnixNano: "0", observedTimeUnixNano: "2000000", body: { stringValue: "zero" } },
		);
		expect(unset!.time).toBe(2);
		expect(zero!.time).toBe(2);
	});

	it("takes the time a log arrived when it has neither time, never 1970", () => {
		const before = Date.now();
		const [row] = logs({
			timeUnixNano: "0",
			observedTimeUnixNano: "0",
			body: { stringValue: "x" },
		});
		expect(row!.time).toBeGreaterThanOrEqual(before);
		expect(row!.time).toBeLessThanOrEqual(Date.now());
	});
});

describe("OTLP values", () => {
	it("keeps an int attribute past 2^53 as its digits, and smaller ones as numbers", () => {
		const row = span({
			attributes: [
				{ key: "big", value: { intValue: "9007199254740993" } },
				{ key: "negative", value: { intValue: "-9223372036854775808" } },
				{ key: "small", value: { intValue: "42" } },
				{ key: "number", value: { intValue: 7 } },
			],
		});
		expect(row.attributes).toEqual({
			big: "9007199254740993",
			negative: "-9223372036854775808",
			small: 42,
			number: 7,
		});
	});

	it("drops a metric point with no finite value, rather than storing 0 or failing the batch", () => {
		const rows = gauge(
			{ timeUnixNano: "1000000", asDouble: null },
			{ timeUnixNano: "2000000", asDouble: "NaN" },
			{ timeUnixNano: "3000000", asDouble: "Infinity" },
			{ timeUnixNano: "4000000", asInt: "5" },
			{ timeUnixNano: "5000000", asDouble: 0 },
		);
		expect(rows.map((m) => [m.time, m.value])).toEqual([
			[4, 5],
			[5, 0],
		]);
	});
});

describe("OTLP metric points", () => {
	const metric = (resource: object, data: Record<string, unknown>) =>
		decodeMetrics({
			resourceMetrics: [{ resource, scopeMetrics: [{ metrics: [{ name: "m", ...data }] }] }],
		});

	it("reads a histogram with no sum, or a point with no value, as no reading", () => {
		const rows = [
			...metric(resource, { histogram: { dataPoints: [{ timeUnixNano: "1000000", count: "3" }] } }),
			...metric(resource, { gauge: { dataPoints: [{ timeUnixNano: "1000000" }] } }),
		];
		expect(rows).toEqual([]);
	});

	it("keeps each instance of an App a series of its own", () => {
		const of = (id: string) => ({
			attributes: [
				...resource.attributes,
				{ key: "service.instance.id", value: { stringValue: id } },
			],
		});
		const point = { gauge: { dataPoints: [{ timeUnixNano: "1000000", asInt: "1" }] } };
		const rows = [...metric(of("one"), point), ...metric(of("two"), point)];
		expect(rows.map((r) => r.attributes)).toEqual([
			{ "service.instance.id": "one" },
			{ "service.instance.id": "two" },
		]);
	});
});
