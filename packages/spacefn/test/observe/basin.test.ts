import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import { BASIN_FIELDS, basin, type PipelineBinding } from "../../src/observe/basin.ts";
import { LOG_COLUMNS, METRIC_COLUMNS, SPAN_COLUMNS } from "../../src/observe/store.ts";

describe("the Basin store", () => {
	it("declares each stream with the store's columns", () => {
		const names = (table: keyof typeof BASIN_FIELDS) => BASIN_FIELDS[table].map((f) => f.name);
		expect(names("spans")).toEqual([...SPAN_COLUMNS]);
		expect(names("logs")).toEqual([...LOG_COLUMNS]);
		expect(names("metrics")).toEqual([...METRIC_COLUMNS]);
	});

	it("sends each row as a record of its stream's fields", async () => {
		const sent: Record<string, readonly Record<string, unknown>[]> = {};
		const pipeline = (table: string): PipelineBinding => ({
			send: async (records) => {
				sent[table] = records;
			},
		});
		const store = basin({
			pipelines: { spans: pipeline("spans"), logs: pipeline("logs"), metrics: pipeline("metrics") },
			account: "account",
			bucket: "bucket",
			token: "token",
		});
		await Effect.runPromise(
			store.write({
				spans: [],
				logs: [
					{
						time: 1,
						app: "web",
						platform: "cloudflare",
						level: "info",
						message: "hi",
						traceId: null,
						spanId: null,
						attributes: {},
					},
				],
				metrics: [],
			}),
		);
		expect(sent.spans).toBeUndefined();
		expect(Object.keys(sent.logs![0]!)).toEqual(BASIN_FIELDS.logs.map((f) => f.name));
	});
});
