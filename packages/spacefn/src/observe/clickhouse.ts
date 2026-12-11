// The ClickHouse Telemetry store, over ClickHouse's HTTP interface with JSONEachRow:
// no driver, so it runs wherever `fetch` does.
import { Effect, Schedule } from "effect";

import { SpaceError } from "../http/errors.ts";
import type { LogRow, MetricRow, SpanRow } from "./otlp.ts";
import {
	LOG_COLUMNS,
	logOf,
	logValues,
	METRIC_COLUMNS,
	metricOf,
	metricValues,
	SPAN_COLUMNS,
	spanOf,
	spanValues,
	whereOf,
	type Store,
} from "./store.ts";

/** Each table and the column its rows age by. */
const TABLES = { spans: "start", logs: "time", metrics: "time" } as const;

const ttlOf = (time: string, ttlDays: number) =>
	`toDateTime(intDiv(toInt64(${time}), 1000)) + INTERVAL ${ttlDays} DAY`;

/** The days a table's TTL keeps a row, read from its `SHOW CREATE` text. */
export const ttlDaysOf = (createQuery: string) => {
	const found = /toIntervalDay\((\d+)\)|INTERVAL\s+(\d+)\s+DAY/i.exec(createQuery);
	return found ? Number(found[1] ?? found[2]) : undefined;
};

/**
 * A block inserted again, as an exporter's retry sends it, is dropped: the
 * last this many blocks of each table are remembered by their hash.
 */
const DEDUPLICATE = "non_replicated_deduplication_window = 1000";

/** How long one call to ClickHouse may take. */
const TIMEOUT = 15_000;

/** The tables, created on first use; rows past `ttlDays` go with ClickHouse's own TTL. */
export const clickhouseSchema = (ttlDays: number) => [
	`CREATE TABLE IF NOT EXISTS spans (
	trace_id String, span_id String, parent_id Nullable(String), app LowCardinality(String),
	platform LowCardinality(String), name String, kind UInt8, start Float64, duration Float64,
	error UInt8, error_type Nullable(String), error_message Nullable(String), stack Nullable(String),
	attributes String
) ENGINE = MergeTree ORDER BY (app, start)
TTL ${ttlOf(TABLES.spans, ttlDays)}
SETTINGS ${DEDUPLICATE}`,
	`CREATE TABLE IF NOT EXISTS logs (
	time Float64, app LowCardinality(String), platform LowCardinality(String), level LowCardinality(String),
	message String, trace_id Nullable(String), span_id Nullable(String), attributes String
) ENGINE = MergeTree ORDER BY (app, time)
TTL ${ttlOf(TABLES.logs, ttlDays)}
SETTINGS ${DEDUPLICATE}`,
	`CREATE TABLE IF NOT EXISTS metrics (
	time Float64, app LowCardinality(String), platform LowCardinality(String), name String,
	kind LowCardinality(String), value Float64, count Float64, attributes String
) ENGINE = MergeTree ORDER BY (name, time)
TTL ${ttlOf(TABLES.metrics, ttlDays)}
SETTINGS ${DEDUPLICATE}`,
];

/** `http://user:password@host:8123/database` as a base URL, credentials and database. */
export const parseUrl = (url: string) => {
	const parsed = new URL(url);
	const database = parsed.pathname.replace(/^\//, "") || "default";
	const auth =
		parsed.username || parsed.password
			? `Basic ${btoa(`${decodeURIComponent(parsed.username || "default")}:${decodeURIComponent(parsed.password)}`)}`
			: undefined;
	return { base: `${parsed.protocol}//${parsed.host}`, database, auth };
};

const quote = (value: unknown) =>
	value === null || value === undefined
		? "NULL"
		: typeof value === "number"
			? String(value)
			: `'${(typeof value === "string" ? value : JSON.stringify(value)).replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

/**
 * A ClickHouse store at `url`. Its tables can't share a transaction, so a batch
 * one of them failed is written again whole: the copies the others took are
 * dropped as repeats.
 */
export const clickhouseStore = (
	url: string,
	ttlDays = 30,
	options: { readonly fetch?: (...args: Parameters<typeof fetch>) => Promise<Response> } = {},
): Store => {
	const send = options.fetch ?? fetch;
	const { base, database, auth } = parseUrl(url);
	const failure = (cause: unknown) =>
		cause instanceof SpaceError
			? cause
			: new SpaceError({
					code: "OBSERVE_CLICKHOUSE",
					message: `ClickHouse: ${cause instanceof Error ? cause.message : String(cause)}`,
					hint: "Check the ClickHouse URL and that the server is up.",
				});
	const call = (sql: string, body?: string, settings: Record<string, string> = {}) =>
		Effect.tryPromise({
			try: async () => {
				const params = new URLSearchParams({ database, query: sql, ...settings });
				const response = await send(`${base}/?${params}`, {
					method: "POST",
					headers: auth ? { authorization: auth } : {},
					body: body ?? "",
					signal: AbortSignal.timeout(TIMEOUT),
				});
				const text = await response.text();
				if (!response.ok) throw new Error(text.trim() || `HTTP ${response.status}`);
				return text;
			},
			catch: failure,
		});
	// A table that was there keeps the TTL and settings it was made with: bring them up to date.
	const retain = Effect.gen(function* () {
		const made = yield* call(
			`SELECT name, create_table_query FROM system.tables WHERE database = currentDatabase() AND name IN ('spans', 'logs', 'metrics') FORMAT JSONEachRow`,
		);
		for (const line of made.split("\n").filter(Boolean)) {
			const { name, create_table_query } = JSON.parse(line) as Record<string, string>;
			const time = TABLES[name as keyof typeof TABLES];
			if (!time) continue;
			if (ttlDaysOf(create_table_query ?? "") !== ttlDays)
				yield* call(`ALTER TABLE ${name} MODIFY TTL ${ttlOf(time, ttlDays)}`);
			if (!create_table_query?.includes(DEDUPLICATE))
				yield* call(`ALTER TABLE ${name} MODIFY SETTING ${DEDUPLICATE}`);
		}
	});
	let ready: Promise<unknown> | undefined;
	const init = Effect.suspend(() =>
		Effect.tryPromise({
			try: () => {
				ready ??= Effect.runPromise(
					Effect.forEach(clickhouseSchema(ttlDays), (sql) => call(sql), { discard: true }).pipe(
						Effect.andThen(retain),
					),
				).catch((error) => {
					ready = undefined;
					throw error;
				});
				return ready;
			},
			catch: failure,
		}),
	);
	// A batch with a key is known by it: a retry whose rows read differently is still dropped.
	const insert = (
		key: string | undefined,
		table: string,
		columns: readonly string[],
		rows: readonly unknown[][],
	) =>
		rows.length === 0
			? Effect.void
			: call(
					`INSERT INTO ${table} FORMAT JSONEachRow`,
					rows
						.map((row) => JSON.stringify(Object.fromEntries(columns.map((c, i) => [c, row[i]]))))
						.join("\n"),
					key === undefined ? {} : { insert_deduplication_token: `${key}:${table}` },
				);
	const select = <A>(
		table: string,
		time: string,
		filter: Parameters<typeof whereOf>[1],
		of: (row: Record<string, unknown>) => A,
		search?: string,
	) => {
		// ClickHouse's HTTP query takes values inline; quote each.
		const { where, params } = whereOf(time, filter);
		let i = 0;
		const sql = where.replace(/\?/g, () => quote(params[i++]));
		const like =
			filter.search && search
				? ` AND positionCaseInsensitive(${search}, ${quote(filter.search)}) > 0`
				: "";
		return init.pipe(
			Effect.andThen(
				call(
					`SELECT * FROM ${table} WHERE ${sql}${like} ORDER BY ${time} DESC LIMIT ${Number(filter.limit ?? 500)} FORMAT JSONEachRow`,
				),
			),
			Effect.map((text) =>
				text
					.split("\n")
					.filter(Boolean)
					.map((line) => of(JSON.parse(line))),
			),
		);
	};
	return {
		name: "clickhouse",
		write: ({ key, spans, logs, metrics }) =>
			init.pipe(
				Effect.andThen(
					Effect.all(
						[
							insert(key, "spans", SPAN_COLUMNS, spans.map(spanValues)),
							insert(key, "logs", LOG_COLUMNS, logs.map(logValues)),
							insert(key, "metrics", METRIC_COLUMNS, metrics.map(metricValues)),
						],
						{ discard: true },
					),
				),
				Effect.retry({ times: 3, schedule: Schedule.exponential("200 millis") }),
			),
		spans: (filter) => select<SpanRow>("spans", "start", filter, spanOf, "name"),
		logs: (filter) => select<LogRow>("logs", "time", filter, logOf, "message"),
		metrics: (filter) => select<MetricRow>("metrics", "time", filter, metricOf),
		// The tables' TTL expires rows.
		expire: () => Effect.void,
	};
};
