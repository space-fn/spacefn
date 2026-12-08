import { SqliteClient } from "@effect/sql-sqlite-node";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Reactivity } from "effect/reactivity";
import { SqlClient } from "effect/sql";

import { transactional, type DbConnection } from "../../src/db/connection.ts";
import { Env } from "../../src/env.ts";
import { requestSpanName } from "../../src/http/app.ts";
import { basin } from "../../src/observe/basin.ts";
import { parseUrl } from "../../src/observe/clickhouse.ts";
import { quantile, summarize, windowStart } from "../../src/observe/dashboard.ts";
import {
	BOUNDS,
	bucketOf,
	clientOccurrence,
	expire,
	CLIENT_GROUPS_PER_HOUR,
	fingerprint,
	HOUR,
	isRequest,
	normalize,
	occurrences,
	bounded,
	recordClientException,
	recordRollups,
	rollups,
	sample,
	sampleLogs,
	topFrame,
} from "../../src/observe/ingest.ts";
import {
	decodeLogs,
	decodeMetrics,
	decodeTraces,
	tryDecode,
	type LogRow,
	type SpanRow,
} from "../../src/observe/otlp.ts";
import { Observe } from "../../src/observe/resource.ts";
import { likePattern, type Store } from "../../src/observe/store.ts";

const resource = {
	attributes: [
		{ key: "app", value: { stringValue: "shops" } },
		{ key: "platform", value: { stringValue: "bun" } },
	],
};

const span = (overrides: Partial<SpanRow> = {}): SpanRow => ({
	traceId: "t1",
	spanId: "s1",
	parentId: null,
	app: "shops",
	platform: "bun",
	name: "Page /",
	kind: 2,
	start: 1_000,
	duration: 10,
	error: false,
	errorType: null,
	errorMessage: null,
	stack: null,
	attributes: {},
	...overrides,
});

describe("the dashboard's reads", () => {
	it("starts a window an hour back at least, and no further than what is kept", () => {
		const HOUR = 3_600_000;
		expect(windowStart(24, 30 * 24 * HOUR, 1e12)).toBe(1e12 - 24 * HOUR);
		expect(windowStart(1e9, 48 * HOUR, 1e12)).toBe(1e12 - 48 * HOUR);
		for (const hours of [0, -5, Number.NaN, Number.POSITIVE_INFINITY])
			expect(windowStart(hours, 48 * HOUR, 1e12)).toBe(1e12 - HOUR);
	});

	it("searches for a % or _ as typed", () => {
		expect(likePattern("50%_off\\")).toBe("%50\\%\\_off\\\\%");
	});
});

describe("OTLP decoding", () => {
	it("gives nothing for JSON that is not OTLP, where the decoders throw", () => {
		const span = { resourceSpans: [{ scopeSpans: [{ spans: [null] }] }] };
		const attrs = { resourceSpans: [{ resource: { attributes: { app: "x" } } }] };
		for (const body of [null, span, attrs]) expect(tryDecode(decodeTraces, body)).toBeUndefined();
		expect(tryDecode(decodeLogs, { resourceLogs: 3 })).toBeUndefined();
		expect(tryDecode(decodeTraces, {})).toEqual([]);
	});

	it("clips an exception's text and keeps its time out of the future", () => {
		const o = bounded(
			{
				fingerprint: "00000000",
				app: "todo",
				type: "Error",
				message: "m".repeat(5000),
				frame: null,
				stack: "s".repeat(20_000),
				time: 9_000,
				traceId: null,
			},
			1_000,
		);
		expect([o.message.length, o.stack?.length, o.time]).toEqual([2000, 8000, 1_000]);
	});

	it("reads spans, their App, Platform and exception", () => {
		const [row] = decodeTraces({
			resourceSpans: [
				{
					resource,
					scopeSpans: [
						{
							spans: [
								{
									traceId: "AB01",
									spanId: "cd02",
									parentSpanId: "",
									name: "Query FindShop",
									startTimeUnixNano: "1700000000000000000",
									endTimeUnixNano: "1700000000012500000",
									status: { code: 2 },
									events: [
										{
											name: "exception",
											attributes: [
												{ key: "exception.type", value: { stringValue: "NotFound" } },
												{ key: "exception.message", value: { stringValue: "no shop" } },
											],
										},
									],
									attributes: [{ key: "user.id", value: { intValue: "7" } }],
								},
							],
						},
					],
				},
			],
		});
		expect(row).toMatchObject({
			traceId: "ab01",
			parentId: null,
			app: "shops",
			platform: "bun",
			start: 1_700_000_000_000,
			duration: 12.5,
			error: true,
			errorType: "NotFound",
			errorMessage: "no shop",
			attributes: { "user.id": 7 },
		});
	});

	it("reads log levels from the severity number", () => {
		const [log] = decodeLogs({
			resourceLogs: [
				{
					resource,
					scopeLogs: [
						{
							logRecords: [
								{ timeUnixNano: "2000000", severityNumber: 17, body: { stringValue: "boom" } },
							],
						},
					],
				},
			],
		});
		expect(log).toMatchObject({ level: "ERROR", message: "boom", time: 2, app: "shops" });
	});

	it("reads histograms as their sum and count", () => {
		const [metric] = decodeMetrics({
			resourceMetrics: [
				{
					resource,
					scopeMetrics: [
						{
							metrics: [
								{
									name: "Query FindShop",
									histogram: { dataPoints: [{ timeUnixNano: "0", sum: 30, count: 3 }] },
								},
							],
						},
					],
				},
			],
		});
		expect(metric).toMatchObject({ kind: "histogram", value: 30, count: 3 });
	});
});

describe("sampling", () => {
	const settings = { sample: 0, slowMs: 1000 };

	it("keeps every trace at 1", () => {
		expect(sample([span()], { ...settings, sample: 1 })).toHaveLength(1);
	});

	it("keeps errors and slow traces whole, even at 0", () => {
		const spans = [
			span({ traceId: "fail", spanId: "a" }),
			span({ traceId: "fail", spanId: "b", parentId: "a", error: true }),
			span({ traceId: "slow", spanId: "c", duration: 1500 }),
			span({ traceId: "fast", spanId: "d" }),
		];
		expect(sample(spans, settings).map((s) => s.spanId)).toEqual(["a", "b", "c"]);
	});

	it("keeps a slow request that joined its caller's trace", () => {
		const joined = span({ traceId: "slow", parentId: "caller", duration: 1500 });
		const inner = span({
			traceId: "long",
			parentId: "a",
			name: "todos.add",
			kind: 1,
			duration: 1500,
		});
		expect(sample([joined, inner], settings)).toEqual([joined]);
	});
});

describe("Exception groups", () => {
	it("groups messages that differ only in ids and numbers", () => {
		expect(normalize(`Shop "acme" 42 not found`)).toBe("Shop <s> <n> not found");
		expect(normalize("Failed to load https://cdn.test/a/b.js?v=3: timeout")).toBe(
			"Failed to load <url> timeout",
		);
		expect(fingerprint("shops", "NotFound", "order 12", null)).toBe(
			fingerprint("shops", "NotFound", "order 99", null),
		);
	});

	it("takes the first frame of the App's own code", () => {
		const stack = [
			"Error: x",
			"    at run (/app/node_modules/effect/dist/a.js:1:2)",
			"    at findShop (/app/modules/shops/shops.ts:10:5)",
		].join("\n");
		expect(topFrame(stack)).toBe("findShop (/app/modules/shops/shops.ts");
	});

	it("counts one occurrence for an error passing through its parents", () => {
		const list = occurrences([
			span({ spanId: "root", error: true, errorType: "NotFound", errorMessage: "no shop" }),
			span({
				spanId: "child",
				parentId: "root",
				error: true,
				errorType: "NotFound",
				errorMessage: "no shop",
				stack: "Error\n    at find (/app/a.ts:1:1)",
			}),
		]);
		expect(list).toHaveLength(1);
		expect(list[0]?.frame).toBe("find (/app/a.ts");
	});

	it("keeps browser exceptions in groups of their own", () => {
		const exception = {
			app: "shops",
			type: "TypeError",
			message: "x is undefined",
			stack: null,
			url: "/",
			time: 1,
		};
		expect(clientOccurrence(exception).fingerprint).toBe(
			`c${fingerprint("shops", "TypeError", "x is undefined", null)}`,
		);
	});
});

describe("rollups", () => {
	it("rolls up requests and concepts by hour, not SQL", () => {
		const list = rollups([
			span({ duration: 3 }),
			span({ spanId: "b", duration: 40, error: true }),
			span({ spanId: "c", parentId: "a", name: "SQL sqlite" }),
			span({ spanId: "d", parentId: "a", name: "Query FindShop", start: HOUR + 5 }),
		]);
		expect(list.map((r) => [r.hour, r.name, r.count, r.errors])).toEqual([
			[0, "Page /", 2, 1],
			[HOUR, "Query FindShop", 1, 0],
		]);
		expect(list[0]?.buckets[bucketOf(3)]).toBe(1);
		// A request that joined its caller's trace has a parent, and still counts.
		const joined = rollups([span({ parentId: "caller" }), span({ parentId: "a", kind: 1 })]);
		expect(joined.map((r) => [r.name, r.count])).toEqual([["Page /", 1]]);
		expect(bucketOf(99_999)).toBe(BOUNDS.length);
	});

	it("reads percentiles from the buckets", () => {
		const buckets = BOUNDS.map(() => 0).concat(0);
		buckets[bucketOf(8)] = 10;
		expect(quantile(buckets, 0.5)).toBe(7.5);
		expect(
			quantile(
				BOUNDS.map(() => 0),
				0.5,
			),
		).toBe(0);
		const [summary] = summarize(
			[
				{
					hour: 0,
					app: "shops",
					name: "Page /",
					count: 10,
					errors: 1,
					total: 80,
					buckets: JSON.stringify(buckets),
				},
			],
			(row) => row.name,
		);
		expect(summary).toMatchObject({ count: 10, errors: 1, avg: 8, p50: 7.5 });
	});

	it("tells requests from background work", () => {
		expect(isRequest("Page /s/:shop")).toBe(true);
		expect(isRequest("Endpoint POST /__space/client-errors")).toBe(true);
		expect(isRequest("RPC")).toBe(true);
		expect(isRequest("GET *")).toBe(true);
		expect(isRequest("Job NotifyAdmin")).toBe(false);
	});
});

describe("recordRollups", () => {
	it.effect("adds to the stored counts and buckets", () =>
		Effect.gen(function* () {
			const db = transactional(yield* SqlClient.SqlClient);
			yield* db.atomic([
				{
					sql: "CREATE TABLE rollups (hour INTEGER NOT NULL, app TEXT NOT NULL, name TEXT NOT NULL, count INTEGER NOT NULL, errors INTEGER NOT NULL, total REAL NOT NULL, buckets TEXT NOT NULL, PRIMARY KEY (hour, app, name))",
				},
			]);
			const rollup = { hour: HOUR, app: "shops", name: "Page /", total: 30 };
			yield* recordRollups(db, [{ ...rollup, count: 2, errors: 1, buckets: [1, 0, 1] }]);
			yield* recordRollups(db, [{ ...rollup, count: 3, errors: 0, buckets: [0, 2, 1] }]);
			expect(yield* db.sql.unsafe("SELECT count, errors, total, buckets FROM rollups")).toEqual([
				{ count: 5, errors: 1, total: 60, buckets: "[1,2,2]" },
			]);
		}).pipe(
			Effect.provide(
				SqliteClient.layer({ filename: ":memory:" }).pipe(Layer.provide(Reactivity.layer)),
			),
		),
	);
});

describe("sampling logs", () => {
	const log = (overrides: Partial<LogRow> = {}): LogRow => ({
		time: 1,
		app: "shops",
		platform: "bun",
		level: "INFO",
		message: "hello",
		traceId: null,
		spanId: null,
		attributes: {},
		...overrides,
	});
	const none = { sample: 0, slowMs: 1000 };

	it("keeps warnings and errors and a kept trace's logs, and drops the rest at 0", () => {
		const logs = [
			log({ message: "plain" }),
			log({ message: "traced", traceId: "kept" }),
			log({ message: "other trace", traceId: "dropped" }),
			log({ message: "bad", level: "ERROR" }),
			log({ message: "odd", level: "WARN", traceId: "dropped" }),
		];
		expect(sampleLogs(logs, new Set(["kept"]), none).map((l) => l.message)).toEqual([
			"traced",
			"bad",
			"odd",
		]);
		expect(sampleLogs(logs, new Set(), { ...none, sample: 1 })).toHaveLength(5);
	});

	it("keeps about the sampled share of logs outside a trace, and a trace's logs whole", () => {
		const half = { ...none, sample: 0.5 };
		const plain = Array.from({ length: 1000 }, (_, i) => log({ time: i, message: `line ${i}` }));
		const kept = sampleLogs(plain, new Set(), half).length;
		expect(kept).toBeGreaterThan(400);
		expect(kept).toBeLessThan(600);
		// With no spans in the batch, a trace's logs follow the hash that keeps its spans.
		const traced = Array.from({ length: 200 }, (_, i) => log({ traceId: `trace-${i % 20}` }));
		const traces = new Set(sampleLogs(traced, new Set(), half).map((l) => l.traceId));
		expect(traces.size).toBeGreaterThan(0);
		expect(traces.size).toBeLessThan(20);
		for (const id of traces) expect(sample([span({ traceId: id! })], half)).toHaveLength(1);
	});
});

describe("browser exception groups", () => {
	const groups = `CREATE TABLE exception_groups (fingerprint TEXT PRIMARY KEY, app TEXT NOT NULL, type TEXT NOT NULL, message TEXT NOT NULL, frame TEXT, stack TEXT, count INTEGER NOT NULL, first_seen REAL NOT NULL, last_seen REAL NOT NULL, last_trace_id TEXT, status TEXT NOT NULL DEFAULT 'open', last_url TEXT)`;
	const thrown = (message: string, app = "shops") => ({
		app,
		type: "Error",
		message,
		stack: null,
		url: "/",
		time: 0,
	});

	it.effect("keeps the page a group was last seen on, without its query", () =>
		Effect.gen(function* () {
			const db = transactional(yield* SqlClient.SqlClient);
			yield* db.atomic([{ sql: groups }]);
			const page = db.sql
				.unsafe<{ last_url: string | null }>("SELECT last_url FROM exception_groups")
				.pipe(Effect.map((rows) => rows[0]?.last_url));
			const at = (url: string) => recordClientException(db, { ...thrown("x failed"), url }, 0);
			yield* at("https://shop.test/cart?token=abc#pay");
			expect(yield* page).toBe("https://shop.test/cart");
			// A report with no page it can read leaves the last one.
			yield* at("not a url");
			expect(yield* page).toBe("https://shop.test/cart");
			yield* at("https://shop.test/checkout");
			expect(yield* page).toBe("https://shop.test/checkout");
		}).pipe(
			Effect.provide(
				SqliteClient.layer({ filename: ":memory:" }).pipe(Layer.provide(Reactivity.layer)),
			),
		),
	);

	it.effect("opens only so many new groups an hour for one App", () =>
		Effect.gen(function* () {
			const db = transactional(yield* SqlClient.SqlClient);
			yield* db.atomic([{ sql: groups }]);
			const count = db.sql
				.unsafe<{ groups: number; seen: number }>(
					"SELECT COUNT(*) AS groups, SUM(count) AS seen FROM exception_groups",
				)
				.pipe(Effect.map((rows) => rows[0]));
			const now = 10 * HOUR;
			const words = (i: number) =>
				`${"abcdefghij"[i % 10]}${"klmnopqrst"[Math.floor(i / 10)]} failed`;
			for (let i = 0; i < CLIENT_GROUPS_PER_HOUR + 5; i++)
				yield* recordClientException(db, thrown(words(i)), now);
			expect(yield* count).toEqual({
				groups: CLIENT_GROUPS_PER_HOUR,
				seen: CLIENT_GROUPS_PER_HOUR,
			});

			// One more of a group that is there still counts, and another App has its own room.
			yield* recordClientException(db, thrown(words(0)), now);
			yield* recordClientException(db, thrown("other app", "blog"), now);
			expect(yield* count).toEqual({
				groups: CLIENT_GROUPS_PER_HOUR + 1,
				seen: CLIENT_GROUPS_PER_HOUR + 2,
			});

			// The hour over, new groups open again.
			yield* recordClientException(db, thrown("later failed"), now + HOUR + 1);
			expect((yield* count)?.groups).toBe(CLIENT_GROUPS_PER_HOUR + 2);
		}).pipe(
			Effect.provide(
				SqliteClient.layer({ filename: ":memory:" }).pipe(Layer.provide(Reactivity.layer)),
			),
		),
	);
});

describe("retention", () => {
	it.effect("deletes raw rows and rollups each past their own retention", () =>
		Effect.gen(function* () {
			const calls: string[] = [];
			const store = {
				expire: (before: number) => Effect.sync(() => void calls.push(`raw < ${before}`)),
			} as unknown as Store;
			const connection = {
				atomic: (statements: Parameters<DbConnection["atomic"]>[0]) =>
					Effect.sync(() => {
						for (const s of statements) calls.push(`${s.sql} [${s.params?.join(", ")}]`);
					}),
			} as unknown as DbConnection;

			yield* expire(
				connection,
				store,
				{ rawMs: 2 * HOUR, rollupsMs: 30 * 24 * HOUR },
				100 * 24 * HOUR,
			);

			expect(calls).toEqual([
				`raw < ${100 * 24 * HOUR - 2 * HOUR}`,
				`DELETE FROM rollups WHERE hour < ? [${70 * 24 * HOUR}]`,
				`DELETE FROM exception_groups WHERE last_seen < ? [${70 * 24 * HOUR}]`,
				`DELETE FROM exception_groups WHERE LENGTH(fingerprint) = 9 AND last_seen < ? [${100 * 24 * HOUR - 2 * HOUR}]`,
				`DELETE FROM counted_batches WHERE time < ? [${99 * 24 * HOUR}]`,
				`DELETE FROM exception_traces WHERE time < ? [${99 * 24 * HOUR}]`,
			]);
		}),
	);
});

describe("request span names", () => {
	it("names the browser-errors Endpoint", () => {
		const name = requestSpanName({ routes: [] });
		expect(
			name({ url: "/__space/client-errors", method: "POST" } as Parameters<typeof name>[0]),
		).toBe("Endpoint POST /__space/client-errors");
	});
});

describe("Observe.make", () => {
	it("takes access, a token or both, not neither", () => {
		expect(() => Observe.make("observe", {})).toThrow(/neither/);
		expect(() =>
			Observe.make("observe", { token: Env.secret("OBSERVE_TOKEN"), sample: 2 }),
		).toThrow(/sample/);
	});
});

describe("stores", () => {
	it("reads ClickHouse URLs with credentials and a database", () => {
		expect(parseUrl("http://u:p%40ss@ch:8123/observe")).toEqual({
			base: "http://ch:8123",
			database: "observe",
			auth: `Basic ${btoa("u:p@ss")}`,
		});
		expect(parseUrl("http://ch:8123").database).toBe("default");
	});

	it.effect("writes Basin rows to their Pipelines and reads them with R2 SQL", () =>
		Effect.gen(function* () {
			const sent: Record<string, unknown[]> = { spans: [], logs: [], metrics: [] };
			const pipeline = (table: string) => ({
				send: async (records: readonly Record<string, unknown>[]) => {
					sent[table]!.push(...records);
				},
			});
			const queries: string[] = [];
			const store = basin({
				pipelines: {
					spans: pipeline("spans"),
					logs: pipeline("logs"),
					metrics: pipeline("metrics"),
				},
				account: "acc",
				bucket: "telemetry",
				token: "t",
				fetch: (async (_url: string, init: RequestInit) => {
					queries.push(JSON.parse(init.body as string).query);
					return Response.json({
						result: {
							rows: [
								{ ...rowOf(span()), name: "Page /" },
								{ ...rowOf(span({ spanId: "s2" })), name: "Job X" },
								// A batch Pipelines delivered again.
								{ ...rowOf(span()), name: "Page /" },
							],
						},
					});
				}) as typeof fetch,
			});
			yield* store.write({ spans: [span()], logs: [], metrics: [] });
			expect(sent.spans).toHaveLength(1);
			expect(sent.spans?.[0]).toMatchObject({ trace_id: "t1", name: "Page /", error: 0 });
			const found = yield* store.spans({ since: 5, app: "o'neil", search: "page" });
			expect(found.map((s) => s.name)).toEqual(["Page /"]);
			const all = yield* store.spans({ since: 0 });
			expect(all.map((s) => s.spanId)).toEqual(["s1", "s2"]);
			expect(queries[0]).toBe(
				"SELECT * FROM observe.spans WHERE start >= 5 AND app = 'o''neil' ORDER BY start DESC LIMIT 5000",
			);
		}),
	);
});

const rowOf = (s: SpanRow) => ({
	trace_id: s.traceId,
	span_id: s.spanId,
	parent_id: s.parentId,
	app: s.app,
	platform: s.platform,
	name: s.name,
	kind: s.kind,
	start: s.start,
	duration: s.duration,
	error: 0,
	attributes: "{}",
});
