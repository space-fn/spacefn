// What every Telemetry store must do with the rows it is given: give each back
// exactly as written, newest first, within the window and filters asked for,
// none dropped, none twice. Each store's test file runs it against a real store.
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import type { LogRow, MetricRow, SpanRow } from "../../src/observe/otlp.ts";
import type { Store } from "../../src/observe/store.ts";

/**
 * An hour ago, with a fraction of a millisecond as OTLP's nanoseconds give one:
 * recent, since ClickHouse's TTL drops rows older than its retention.
 */
const T = Math.floor(Date.now() / 1000) * 1000 - 3_600_000 + 123.456;

/** Text that a careless encoding would change: quotes, escapes, LIKE wildcards, newlines, emoji. */
const AWKWARD = `café ☕ 'single' "double" \\back\\slash 50%_off\nline two\ttab 𝒳`;

let apps = 0;
/** An App name of the test's own, so tests sharing one server read only their own rows. */
const freshApp = () => `app-${Date.now().toString(36)}-${apps++}`;

export const spanRow = (app: string, overrides: Partial<SpanRow> = {}): SpanRow => ({
	traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
	spanId: "00f067aa0ba902b7",
	parentId: null,
	app,
	platform: "bun",
	name: "Page /",
	kind: 2,
	start: T,
	duration: 12.345678,
	error: false,
	errorType: null,
	errorMessage: null,
	stack: null,
	attributes: {},
	...overrides,
});

export const logRow = (app: string, overrides: Partial<LogRow> = {}): LogRow => ({
	time: T,
	app,
	platform: "bun",
	level: "INFO",
	message: "hello",
	traceId: null,
	spanId: null,
	attributes: {},
	...overrides,
});

export const metricRow = (app: string, overrides: Partial<MetricRow> = {}): MetricRow => ({
	time: T,
	app,
	platform: "bun",
	name: "Query FindShop",
	kind: "gauge",
	value: 1,
	count: 1,
	attributes: {},
	...overrides,
});

const none = { spans: [], logs: [], metrics: [] };

/** Runs a test's body with a store of its own, or one it shares with other tests. */
export type WithStore = (
	body: (store: Store) => Effect.Effect<void, unknown>,
) => Effect.Effect<void, unknown>;

/** The contract, for the stores `withStore` gives; `expires` when the store deletes rows itself. */
export const storeContract = (
	withStore: WithStore,
	options: { readonly expires: boolean; readonly timeout?: number },
) => {
	const test = (name: string, body: (store: Store, app: string) => Effect.Effect<void, unknown>) =>
		it.effect(name, () => withStore((store) => body(store, freshApp())), options.timeout);

	test("gives a span back exactly as written, every field and attribute", (store, app) =>
		Effect.gen(function* () {
			const written = spanRow(app, {
				parentId: "b7ad6b7169203331",
				name: `Page /${AWKWARD}`,
				kind: 5,
				duration: 0.001234,
				error: true,
				errorType: "TypeError",
				errorMessage: AWKWARD,
				stack: `TypeError: x\n    at f (src/a.ts:1:2)\n    at g (src/b.ts:3:4)`,
				attributes: {
					text: AWKWARD,
					int: 42,
					negative: -7,
					fraction: 0.1 + 0.2,
					tiny: 1e-9,
					huge: 1e300,
					// Past 2^53: kept as its digits, never rounded.
					big: "9007199254740993",
					yes: true,
					no: false,
					nothing: null,
					list: [1, "two", false, null, [3]],
					map: { nested: { deeper: "yes" }, empty: {} },
					"dotted.key": "v",
				},
			});
			yield* store.write({ ...none, spans: [written] });
			expect(yield* store.spans({ since: 0, app })).toEqual([written]);
		}));

	test("keeps an empty error message apart from none", (store, app) =>
		Effect.gen(function* () {
			const written = spanRow(app, {
				error: true,
				errorType: "Error",
				errorMessage: "",
				stack: "",
			});
			yield* store.write({ ...none, spans: [written] });
			expect(yield* store.spans({ since: 0, app })).toEqual([written]);
		}));

	test("gives logs and metrics back exactly as written", (store, app) =>
		Effect.gen(function* () {
			const logs = [
				logRow(app, {
					level: "WARN",
					message: AWKWARD,
					traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
					spanId: "00f067aa0ba902b7",
					attributes: { n: 1.5, s: AWKWARD },
				}),
				logRow(app, { time: T - 1, message: "" }),
			];
			const metrics = [
				metricRow(app, {
					kind: "histogram",
					value: 0.1 + 0.2,
					count: 3,
					attributes: { route: "/" },
				}),
				metricRow(app, { time: T - 1, kind: "sum", value: 1e15 + 0.5, name: "requests" }),
				metricRow(app, { time: T - 2, value: -1e-9, name: AWKWARD }),
			];
			yield* store.write({ spans: [], logs, metrics });
			expect(yield* store.logs({ since: 0, app })).toEqual(logs);
			expect(yield* store.metrics({ since: 0, app })).toEqual(metrics);
		}));

	test("stores a large batch whole: none dropped, none twice", (store, app) =>
		Effect.gen(function* () {
			const n = 257;
			const spans = Array.from({ length: n }, (_, i) =>
				spanRow(app, { spanId: `s${i}`, start: T - i, attributes: { i } }),
			);
			const logs = Array.from({ length: n }, (_, i) =>
				logRow(app, { time: T - i, message: `m${i}` }),
			);
			const metrics = Array.from({ length: n }, (_, i) =>
				metricRow(app, { time: T - i, value: i }),
			);
			yield* store.write({ spans, logs, metrics });
			expect(yield* store.spans({ since: 0, app, limit: 1000 })).toEqual(spans);
			expect(yield* store.logs({ since: 0, app, limit: 1000 })).toEqual(logs);
			expect(yield* store.metrics({ since: 0, app, limit: 1000 })).toEqual(metrics);
		}));

	test("reads a window from `since`, inclusive, to `until`, exclusive, newest first", (store, app) =>
		Effect.gen(function* () {
			const at = (start: number) => spanRow(app, { spanId: `s${start}`, start });
			yield* store.write({ ...none, spans: [T - 0.001, T, T + 0.5, T + 1, T + 1.001].map(at) });
			const window = yield* store.spans({ since: T, until: T + 1, app });
			expect(window.map((s) => s.start)).toEqual([T + 0.5, T]);
			yield* store.write({ ...none, logs: [T - 1, T, T + 1].map((time) => logRow(app, { time })) });
			expect((yield* store.logs({ since: T, until: T + 1, app })).map((l) => l.time)).toEqual([T]);
			yield* store.write({
				...none,
				metrics: [T - 1, T, T + 1].map((time) => metricRow(app, { time })),
			});
			expect((yield* store.metrics({ since: T, until: T + 1, app })).map((m) => m.time)).toEqual([
				T,
			]);
		}));

	test("keeps the newest rows when a limit cuts the window", (store, app) =>
		Effect.gen(function* () {
			const spans = [3, 1, 4, 2].map((i) => spanRow(app, { spanId: `s${i}`, start: T + i }));
			yield* store.write({ ...none, spans });
			expect((yield* store.spans({ since: 0, app, limit: 2 })).map((s) => s.spanId)).toEqual([
				"s4",
				"s3",
			]);
		}));

	test("filters by App, trace, name, root, error, duration and level", (store, app) =>
		Effect.gen(function* () {
			const other = `${app}-other`;
			yield* store.write({
				spans: [
					spanRow(app, { spanId: "root", traceId: "aa", duration: 50 }),
					spanRow(app, {
						spanId: "child",
						traceId: "aa",
						parentId: "root",
						name: "SQL select",
						kind: 3,
						start: T - 0.5,
					}),
					// A request that joined its caller's trace: where its App's part starts.
					spanRow(app, { spanId: "joined", traceId: "cc", parentId: "caller", start: T - 1 }),
					spanRow(app, {
						spanId: "failed",
						traceId: "bb",
						error: true,
						errorType: "E",
						start: T + 1,
					}),
					spanRow(other, { spanId: "elsewhere" }),
				],
				logs: [
					logRow(app, { level: "ERROR", message: "bad", traceId: "aa" }),
					logRow(app, { level: "INFO", message: "fine", time: T + 1 }),
				],
				metrics: [metricRow(app, { name: "a" }), metricRow(app, { name: "b", time: T + 1 })],
			});
			const ids = (filter: Parameters<Store["spans"]>[0]) =>
				Effect.map(store.spans(filter), (rows) => rows.map((s) => s.spanId));
			expect(yield* ids({ since: 0, app })).toEqual(["failed", "root", "child", "joined"]);
			expect(yield* ids({ since: 0, app: other })).toEqual(["elsewhere"]);
			expect(yield* ids({ since: 0, app, traceId: "aa" })).toEqual(["root", "child"]);
			expect(yield* ids({ since: 0, app, name: "SQL select" })).toEqual(["child"]);
			expect(yield* ids({ since: 0, app, rootOnly: true })).toEqual(["failed", "root", "joined"]);
			expect(yield* ids({ since: 0, app, errorOnly: true })).toEqual(["failed"]);
			expect(yield* ids({ since: 0, app, minDuration: 50 })).toEqual(["root"]);
			expect((yield* store.logs({ since: 0, app, level: "ERROR" })).map((l) => l.message)).toEqual([
				"bad",
			]);
			expect((yield* store.logs({ since: 0, app, traceId: "aa" })).map((l) => l.message)).toEqual([
				"bad",
			]);
			expect((yield* store.metrics({ since: 0, app, name: "a" })).map((m) => m.name)).toEqual([
				"a",
			]);
		}));

	test("matches a name prefix exactly: its case, and its % and _ as written", (store, app) =>
		Effect.gen(function* () {
			const names = [
				"Job send_mail",
				"Job sendXmail",
				"job lower",
				"Jobless",
				"Job 100%",
				"Job 1000",
			];
			yield* store.write({
				...none,
				spans: names.map((name, i) => spanRow(app, { spanId: `s${i}`, name, start: T - i })),
			});
			const named = (namePrefix: string) =>
				Effect.map(store.spans({ since: 0, app, namePrefix }), (rows) => rows.map((s) => s.name));
			expect(yield* named("Job ")).toEqual([
				"Job send_mail",
				"Job sendXmail",
				"Job 100%",
				"Job 1000",
			]);
			expect(yield* named("Job send_")).toEqual(["Job send_mail"]);
			expect(yield* named("Job 100%")).toEqual(["Job 100%"]);
		}));

	test("searches names and messages for the text as typed, in any case", (store, app) =>
		Effect.gen(function* () {
			yield* store.write({
				...none,
				spans: [
					spanRow(app, { spanId: "a", name: "Page /50%_off" }),
					spanRow(app, { spanId: "b", name: "Page /500-off", start: T - 1 }),
				],
				logs: [
					logRow(app, { message: "it's 50%_OFF today" }),
					logRow(app, { message: "it's 500 off", time: T - 1 }),
				],
			});
			const spans = yield* store.spans({ since: 0, app, search: "50%_off" });
			expect(spans.map((s) => s.spanId)).toEqual(["a"]);
			const logs = yield* store.logs({ since: 0, app, search: "it's 50%_off" });
			expect(logs.map((l) => l.message)).toEqual(["it's 50%_OFF today"]);
		}));

	test("stores a batch sent again once, as an exporter's retry sends it", (store, app) =>
		Effect.gen(function* () {
			const batch = {
				spans: [spanRow(app, { spanId: "a" }), spanRow(app, { spanId: "b", start: T - 1 })],
				logs: [logRow(app), logRow(app)],
				metrics: [metricRow(app)],
			};
			yield* store.write(batch);
			yield* store.write(batch);
			expect(yield* store.spans({ since: 0, app })).toEqual(batch.spans);
			// The same line logged twice is two lines: only the batch sent again is one.
			expect(yield* store.logs({ since: 0, app })).toEqual(batch.logs);
			expect(yield* store.metrics({ since: 0, app })).toEqual(batch.metrics);
		}));

	test("stores a batch sent again under its key once, though its rows read differently", (store, app) =>
		Effect.gen(function* () {
			// A log sent with no time is given the time it arrives: the retry's differs.
			const first = { key: `${app}-request`, spans: [], logs: [logRow(app)], metrics: [] };
			yield* store.write(first);
			yield* store.write({ ...first, logs: [logRow(app, { time: T + 1 })] });
			expect(yield* store.logs({ since: 0, app })).toEqual(first.logs);
		}));

	test("writes nothing for an empty batch", (store, app) =>
		Effect.gen(function* () {
			yield* store.write(none);
			expect(yield* store.spans({ since: 0, app })).toEqual([]);
		}));

	if (options.expires)
		test("expires rows strictly older than the cutoff, and no others", (store, app) =>
			Effect.gen(function* () {
				yield* store.write({
					spans: [T - 1, T, T + 1].map((start) => spanRow(app, { spanId: `s${start}`, start })),
					logs: [T - 1, T, T + 1].map((time) => logRow(app, { time })),
					metrics: [T - 1, T, T + 1].map((time) => metricRow(app, { time })),
				});
				yield* store.expire(T);
				expect((yield* store.spans({ since: 0, app })).map((s) => s.start)).toEqual([T + 1, T]);
				expect((yield* store.logs({ since: 0, app })).map((l) => l.time)).toEqual([T + 1, T]);
				expect((yield* store.metrics({ since: 0, app })).map((m) => m.time)).toEqual([T + 1, T]);
			}));
};
