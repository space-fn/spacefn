// The Telemetry store: where raw spans, logs and metrics go. SQLite (Observe's own
// Database) in `space dev` and by default on Bun, ClickHouse when asked, Basin on Cloudflare.
import { Context, Effect } from "effect";

import type { DbConnection } from "../db/connection.ts";
import { inserts, query } from "./db.ts";
import type { Attributes, LogRow, MetricRow, SpanRow } from "./otlp.ts";

export interface Window {
	readonly app?: string;
	/** Milliseconds since the epoch. */
	readonly since: number;
	readonly until?: number;
	readonly limit?: number;
}

export interface SpanFilter extends Window {
	readonly name?: string;
	readonly namePrefix?: string;
	readonly rootOnly?: boolean;
	readonly errorOnly?: boolean;
	readonly traceId?: string;
	/** In milliseconds. */
	readonly minDuration?: number;
	readonly search?: string;
}

export interface LogFilter extends Window {
	readonly level?: string;
	readonly traceId?: string;
	readonly search?: string;
}

export interface MetricFilter extends Window {
	readonly name?: string;
}

export interface Batch {
	/**
	 * The batch's identity, a {@link batchKey} of the request it came in: an exporter's
	 * retry sends the same request, though rows read from it, such as a log's time where
	 * it had none, can differ. A batch without one is known by its rows.
	 */
	readonly key?: string;
	readonly spans: readonly SpanRow[];
	readonly logs: readonly LogRow[];
	readonly metrics: readonly MetricRow[];
}

export interface Store {
	readonly name: string;
	readonly write: (batch: Batch) => Effect.Effect<void, unknown>;
	readonly spans: (filter: SpanFilter) => Effect.Effect<readonly SpanRow[], unknown>;
	readonly logs: (filter: LogFilter) => Effect.Effect<readonly LogRow[], unknown>;
	readonly metrics: (filter: MetricFilter) => Effect.Effect<readonly MetricRow[], unknown>;
	/** Deletes raw rows older than `before`, in milliseconds since the epoch. */
	readonly expire: (before: number) => Effect.Effect<void, unknown>;
}

/** The **Telemetry store** Observe writes raw spans, logs and metrics to. */
export class TelemetryStore extends Context.Service<TelemetryStore, Store>()(
	"spacefn/observe/TelemetryStore",
) {}

const DEFAULT_LIMIT = 500;

/** How long a batch's key is kept: far longer than an exporter goes on retrying. */
export const KEY_MS = 86_400_000;

/** A batch's identity, a SHA-256 of its rows: what is sent again has the same one. */
export const batchKey = (batch: unknown) =>
	Effect.promise(async () => {
		const digest = await crypto.subtle.digest(
			"SHA-256",
			new TextEncoder().encode(JSON.stringify(batch)),
		);
		return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
	});

/** `where` clauses for a filter, with `?` parameters; `time` is the column the window is on. */
export const whereOf = (
	time: string,
	filter: Window & Partial<SpanFilter & LogFilter & MetricFilter>,
	placeholder: (i: number) => string = () => "?",
) => {
	const clauses: string[] = [];
	const params: unknown[] = [];
	const add = (clause: (p: string) => string, value: unknown) => {
		params.push(value);
		clauses.push(clause(placeholder(params.length)));
	};
	add((p) => `${time} >= ${p}`, filter.since);
	if (filter.until !== undefined) add((p) => `${time} < ${p}`, filter.until);
	if (filter.app) add((p) => `app = ${p}`, filter.app);
	if (filter.traceId) add((p) => `trace_id = ${p}`, filter.traceId);
	if (filter.name) add((p) => `name = ${p}`, filter.name);
	// A range, not `LIKE`: exact in case and in `%` and `_`, the same on every store.
	// Every name that starts with the prefix sorts from it to it followed by the last code point.
	if (filter.namePrefix) {
		add((p) => `name >= ${p}`, filter.namePrefix);
		add((p) => `name < ${p}`, `${filter.namePrefix}\u{10FFFF}`);
	}
	// Where an App's part of a trace starts (`isRoot`): no parent, or a request the
	// server answered for a caller whose trace it joined, which has the caller's span as parent.
	if (filter.rootOnly) clauses.push("(parent_id IS NULL OR kind = 2)");
	if (filter.errorOnly) clauses.push("error = 1");
	if (filter.minDuration !== undefined) add((p) => `duration >= ${p}`, filter.minDuration);
	if (filter.level) add((p) => `level = ${p}`, filter.level);
	return { where: clauses.join(" AND "), params };
};

/** A nullable text column: `""` stays `""`, only a missing value is `null`. */
const text = (value: unknown) => (typeof value === "string" ? value : null);

const json = (text: unknown): Attributes => {
	try {
		return typeof text === "string" ? JSON.parse(text) : ((text ?? {}) as Attributes);
	} catch {
		return {};
	}
};

/** A stored span, as SQLite or ClickHouse gives it back. */
export const spanOf = (row: Record<string, unknown>): SpanRow => ({
	traceId: String(row.trace_id),
	spanId: String(row.span_id),
	parentId: text(row.parent_id),
	app: String(row.app),
	platform: String(row.platform),
	name: String(row.name),
	kind: Number(row.kind),
	start: Number(row.start),
	duration: Number(row.duration),
	error: Number(row.error) === 1,
	errorType: text(row.error_type),
	errorMessage: text(row.error_message),
	stack: text(row.stack),
	attributes: json(row.attributes),
});

export const logOf = (row: Record<string, unknown>): LogRow => ({
	time: Number(row.time),
	app: String(row.app),
	platform: String(row.platform),
	level: String(row.level),
	message: String(row.message),
	traceId: text(row.trace_id),
	spanId: text(row.span_id),
	attributes: json(row.attributes),
});

export const metricOf = (row: Record<string, unknown>): MetricRow => ({
	time: Number(row.time),
	app: String(row.app),
	platform: String(row.platform),
	name: String(row.name),
	kind: row.kind as MetricRow["kind"],
	value: Number(row.value),
	count: Number(row.count),
	attributes: json(row.attributes),
});

export const SPAN_COLUMNS = [
	"trace_id",
	"span_id",
	"parent_id",
	"app",
	"platform",
	"name",
	"kind",
	"start",
	"duration",
	"error",
	"error_type",
	"error_message",
	"stack",
	"attributes",
] as const;
export const LOG_COLUMNS = [
	"time",
	"app",
	"platform",
	"level",
	"message",
	"trace_id",
	"span_id",
	"attributes",
] as const;
export const METRIC_COLUMNS = [
	"time",
	"app",
	"platform",
	"name",
	"kind",
	"value",
	"count",
	"attributes",
] as const;

export const spanValues = (s: SpanRow) => [
	s.traceId,
	s.spanId,
	s.parentId,
	s.app,
	s.platform,
	s.name,
	s.kind,
	s.start,
	s.duration,
	s.error ? 1 : 0,
	s.errorType,
	s.errorMessage,
	s.stack,
	JSON.stringify(s.attributes),
];
export const logValues = (l: LogRow) => [
	l.time,
	l.app,
	l.platform,
	l.level,
	l.message,
	l.traceId,
	l.spanId,
	JSON.stringify(l.attributes),
];
export const metricValues = (m: MetricRow) => [
	m.time,
	m.app,
	m.platform,
	m.name,
	m.kind,
	m.value,
	m.count,
	JSON.stringify(m.attributes),
];

/** `text` as a `LIKE` pattern that finds it anywhere, its own `%`, `_` and `\` read as themselves. */
export const likePattern = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** Raw telemetry in Observe's own Database: `space dev`'s store, unsampled. */
export const sqliteStore = (connection: DbConnection): Store => {
	const select = <A>(
		table: string,
		time: string,
		filter: Window & Partial<SpanFilter & LogFilter>,
		of: (row: Record<string, unknown>) => A,
		search?: string,
	) => {
		const { where, params } = whereOf(time, filter);
		// SQLite's LIKE ignores ASCII case, Postgres' ILIKE any case.
		const op = connection.dialect === "postgres" ? "ILIKE" : "LIKE";
		const like = filter.search ? ` AND ${search} ${op} ? ESCAPE '\\'` : "";
		if (filter.search) params.push(likePattern(filter.search));
		params.push(filter.limit ?? DEFAULT_LIMIT);
		return Effect.map(
			query<Record<string, unknown>>(
				connection,
				`SELECT * FROM ${table} WHERE ${where}${like} ORDER BY ${time} DESC LIMIT ?`,
				params,
			),
			(rows) => rows.map(of),
		);
	};
	return {
		name: "sqlite",
		// A batch sent again, as an exporter retries one whose answer it lost, is written once.
		write: (batch) =>
			Effect.gen(function* () {
				const statements = [
					...inserts("spans", SPAN_COLUMNS, batch.spans.map(spanValues)),
					...inserts("logs", LOG_COLUMNS, batch.logs.map(logValues)),
					...inserts("metrics", METRIC_COLUMNS, batch.metrics.map(metricValues)),
				];
				if (statements.length === 0) return;
				const key = batch.key ?? (yield* batchKey(batch));
				const seen = yield* query(connection, "SELECT 1 FROM written_batches WHERE key = ?", [key]);
				if (seen.length) return;
				yield* connection.atomic([
					{
						sql: "INSERT INTO written_batches (key, time) VALUES (?, ?)",
						params: [key, Date.now()],
					},
					...statements,
				]);
			}),
		spans: (filter) => select("spans", "start", filter, spanOf, "name"),
		logs: (filter) => select("logs", "time", filter, logOf, "message"),
		metrics: (filter) => select("metrics", "time", filter, metricOf),
		expire: (before) =>
			connection.atomic([
				{ sql: "DELETE FROM spans WHERE start < ?", params: [before] },
				{ sql: "DELETE FROM logs WHERE time < ?", params: [before] },
				{ sql: "DELETE FROM metrics WHERE time < ?", params: [before] },
				{ sql: "DELETE FROM written_batches WHERE time < ?", params: [Date.now() - KEY_MS] },
			]),
	};
};
