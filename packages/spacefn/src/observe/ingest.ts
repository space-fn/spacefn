// What Observe does with a batch: samples traces, groups exceptions, rolls spans up
// by the hour, then writes the raw rows to the Telemetry store.
import { Effect } from "effect";

import type { DbConnection, SqlStatement } from "../db/connection.ts";
import { query } from "./db.ts";
import type { ClientException, LogRow, MetricRow, SpanRow } from "./otlp.ts";
import { batchKey, KEY_MS, type Store } from "./store.ts";

/** Histogram bounds of the rollups, in milliseconds; the last bucket is everything above. */
export const BOUNDS = [1, 2, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000] as const;

export interface Settings {
	/** The share of traces kept, 0 to 1. */
	readonly sample: number;
	/** A root span this long or longer keeps its trace. */
	readonly slowMs: number;
}

/** A stable 32-bit hash, FNV-1a, for sampling and fingerprints. */
export const hash = (text: string) => {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return h >>> 0;
};

/** OTLP's span kind of a request a server answers. */
const SERVER = 2;

/** A request: a root span the HTTP server named, not a Job, Schedule or queue run. */
export const isRequest = (name: string) => /^(Page |Endpoint |RPC$|[A-Z]+ \*$)/.test(name);

/**
 * Whether a span is where its App's part of a trace starts: one with no
 * parent, or a request the server answered for a caller whose trace it
 * joined (`trustTraceParent`), which has the caller's span as its parent.
 */
export const isRoot = (span: SpanRow) =>
	span.parentId === null || (span.kind === SERVER && isRequest(span.name));

/**
 * The spans kept: every span of a sampled trace, and of any trace with an
 * error or a slow root in this batch. The hash is of the trace id, so a trace
 * split over batches is kept or dropped whole, errors aside.
 */
export const sample = (spans: readonly SpanRow[], settings: Settings): SpanRow[] => {
	if (settings.sample >= 1) return [...spans];
	const keep = new Set<string>();
	for (const span of spans)
		if (span.error || (isRoot(span) && span.duration >= settings.slowMs)) keep.add(span.traceId);
	return spans.filter(
		(span) => keep.has(span.traceId) || hash(span.traceId) / 0x100000000 < settings.sample,
	);
};

/** Levels kept whatever the sample: what went wrong is worth more than its volume. */
const ALWAYS_KEPT = new Set(["WARN", "WARNING", "ERROR", "FATAL"]);

/**
 * The logs kept: warnings and errors, the logs of a trace that is kept (one
 * of `traces`, or by the same hash of its id that keeps its spans, since logs
 * and spans come in separate batches), and of the logs outside any trace the
 * same share, by a hash of their time and message.
 */
export const sampleLogs = (
	logs: readonly LogRow[],
	traces: ReadonlySet<string>,
	settings: Settings,
): LogRow[] => {
	if (settings.sample >= 1) return [...logs];
	const sampled = (text: string) => hash(text) / 0x100000000 < settings.sample;
	return logs.filter(
		(log) =>
			ALWAYS_KEPT.has(log.level) ||
			(log.traceId
				? traces.has(log.traceId) || sampled(log.traceId)
				: sampled(`${log.time} ${log.message}`)),
	);
};

/** The first stack frame outside node_modules and Effect: where the exception came from. */
export const topFrame = (stack: string | null) =>
	stack
		?.split("\n")
		.map((line) => line.trim())
		.find((line) => line.startsWith("at ") && !/node_modules|effect\/|\(native\)|node:/.test(line))
		?.replace(/:\d+:\d+\)?$/, "")
		.replace(/^at /, "") ?? null;

/** The message without what differs between occurrences: ids, numbers, quoted values. */
export const normalize = (message: string) =>
	message
		.replace(/\bhttps?:\/\/[^\s"')]+/gi, "<url>")
		.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<id>")
		.replace(/\b[0-9a-f]{16,}\b/gi, "<id>")
		.replace(/\d+/g, "<n>")
		.replace(/"[^"]*"|'[^']*'/g, "<s>");

export interface Occurrence {
	readonly fingerprint: string;
	readonly app: string;
	readonly type: string;
	readonly message: string;
	readonly frame: string | null;
	readonly stack: string | null;
	readonly time: number;
	readonly traceId: string | null;
}

export const fingerprint = (app: string, type: string, message: string, frame: string | null) =>
	hash(`${app}\n${type}\n${normalize(message)}\n${frame ?? ""}`)
		.toString(16)
		.padStart(8, "0");

/**
 * One occurrence per trace and group: a failure marks every span it passes
 * through, so only the innermost span with the exception counts.
 */
export const occurrences = (spans: readonly SpanRow[]): Occurrence[] => {
	const parents = new Set(spans.filter((s) => s.error).map((s) => s.parentId));
	const seen = new Set<string>();
	const out: Occurrence[] = [];
	for (const span of spans) {
		if (!span.error || !span.errorType) continue;
		const message = span.errorMessage ?? "";
		const frame = topFrame(span.stack);
		const print = fingerprint(span.app, span.errorType, message, frame);
		const key = `${span.traceId}/${print}`;
		// An error span whose child also failed is the same exception, passing through.
		if (seen.has(key) || (parents.has(span.spanId) && !span.stack)) continue;
		seen.add(key);
		out.push({
			fingerprint: print,
			app: span.app,
			type: span.errorType,
			message,
			frame,
			stack: span.stack,
			time: span.start + span.duration,
			traceId: span.traceId,
		});
	}
	return out;
};

/**
 * A browser's exception. Anyone can post one, so its fingerprint has a prefix
 * no server fingerprint has: a made-up report can't land in a server
 * exception's group, rewrite its message and stack, or open it again.
 */
export const clientOccurrence = (exception: ClientException): Occurrence => {
	const frame = topFrame(exception.stack);
	return {
		fingerprint: `c${fingerprint(exception.app, exception.type, exception.message, frame)}`,
		app: exception.app,
		type: exception.type,
		message: exception.message,
		frame,
		stack: exception.stack,
		time: exception.time,
		traceId: null,
	};
};

/**
 * The page a browser's exception came from: its origin and path, without the
 * query and fragment, which can hold what a visitor typed or a token.
 */
export const pageOf = (url: string) => {
	try {
		const { origin, pathname } = new URL(url);
		return `${origin}${pathname}`.slice(0, 500);
	} catch {
		return null;
	}
};

/** How many new groups of browser exceptions one App can open in an hour: anyone can report one. */
export const CLIENT_GROUPS_PER_HOUR = 30;

/** Which groups are a browser's: {@link clientOccurrence} gives them one character more. */
const IS_CLIENT = "LENGTH(fingerprint) = 9";

/**
 * Adds a browser's exception to its group. A new group is opened only while
 * its App has opened fewer than {@link CLIENT_GROUPS_PER_HOUR} in the last
 * hour; one more of a group that exists always counts.
 */
export const recordClientException = (
	connection: DbConnection,
	exception: ClientException,
	now = Date.now(),
) => {
	const o = clientOccurrence(exception);
	return connection.atomic([
		{
			sql: `INSERT INTO exception_groups AS g (fingerprint, app, type, message, frame, stack, count, first_seen, last_seen, last_trace_id, status, last_url)
SELECT ?, ?, ?, ?, ?, ?, 1, ?, ?, NULL, 'open', ?
WHERE EXISTS (SELECT 1 FROM exception_groups WHERE fingerprint = ?)
	OR (SELECT COUNT(*) FROM exception_groups WHERE app = ? AND ${IS_CLIENT} AND first_seen >= ?) < ?
ON CONFLICT (fingerprint) DO UPDATE SET
	count = g.count + 1,
	stack = COALESCE(excluded.stack, g.stack),
	last_seen = ${greatest(connection)}(g.last_seen, excluded.last_seen),
	last_url = COALESCE(excluded.last_url, g.last_url),
	status = CASE WHEN g.status = 'resolved' THEN 'open' ELSE g.status END`,
			params: [
				o.fingerprint,
				o.app,
				o.type,
				o.message,
				o.frame,
				o.stack,
				now,
				now,
				pageOf(exception.url),
				o.fingerprint,
				o.app,
				now - HOUR,
				CLIENT_GROUPS_PER_HOUR,
			],
		},
	]);
};

/** The longest message and stack a group keeps, as the browser's route clips them. */
const MESSAGE_LIMIT = 2000;
const STACK_LIMIT = 8000;

/**
 * An occurrence as a group stores it: its text clipped, and its time no later
 * than now, so a sender's clock can't make a group that sorts first and never
 * expires.
 */
export const bounded = (o: Occurrence, now = Date.now()): Occurrence => ({
	...o,
	type: o.type.slice(0, 200),
	message: o.message.slice(0, MESSAGE_LIMIT),
	stack: o.stack === null ? null : o.stack.slice(0, STACK_LIMIT),
	time: Math.min(o.time, now),
});

/**
 * Adds occurrences to their Exception groups; a resolved group that recurs opens again.
 * A trace counts once in a group: its spans can come in more than one batch, with
 * other traces' between them, so the traces a group saw in the last day are kept.
 */
export const recordExceptions = (connection: DbConnection, list: readonly Occurrence[]) =>
	list.length === 0 ? Effect.void : connection.atomic(exceptionStatements(connection, list));

/** SQLite's two-argument `MAX` and `MIN`, as Postgres spells them. */
const greatest = (connection: Pick<DbConnection, "dialect">) =>
	connection.dialect === "postgres" ? "GREATEST" : "MAX";
const least = (connection: Pick<DbConnection, "dialect">) =>
	connection.dialect === "postgres" ? "LEAST" : "MIN";

const exceptionStatements = (
	connection: Pick<DbConnection, "dialect">,
	list: readonly Occurrence[],
	now = Date.now(),
): SqlStatement[] =>
	list.flatMap((o) => [
		{
			sql: `INSERT INTO exception_groups AS g (fingerprint, app, type, message, frame, stack, count, first_seen, last_seen, last_trace_id, status)
VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 'open')
ON CONFLICT (fingerprint) DO UPDATE SET
	count = g.count + CASE WHEN g.last_trace_id = excluded.last_trace_id OR EXISTS (
		SELECT 1 FROM exception_traces t WHERE t.fingerprint = excluded.fingerprint AND t.trace_id = excluded.last_trace_id
	) THEN 0 ELSE 1 END,
	message = excluded.message,
	stack = COALESCE(excluded.stack, g.stack),
	first_seen = ${least(connection)}(g.first_seen, excluded.first_seen),
	last_seen = ${greatest(connection)}(g.last_seen, excluded.last_seen),
	last_trace_id = COALESCE(excluded.last_trace_id, g.last_trace_id),
	status = CASE WHEN g.status = 'resolved' THEN 'open' ELSE g.status END`,
			params: [
				o.fingerprint,
				o.app,
				o.type,
				o.message,
				o.frame,
				o.stack,
				o.time,
				o.time,
				o.traceId,
			],
		},
		...(o.traceId === null
			? []
			: [
					{
						sql: "INSERT INTO exception_traces (fingerprint, trace_id, time) VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
						params: [o.fingerprint, o.traceId, now],
					},
				]),
	]);

/** Whether a span is rolled up: a request (a root span), or a Job, Schedule, Query, Command or Event. */
export const rolledUp = (span: SpanRow) =>
	isRoot(span) || /^(Job|Schedule|Query|Command|Event) /.test(span.name);

export const HOUR = 3_600_000;

export interface Rollup {
	readonly hour: number;
	readonly app: string;
	readonly name: string;
	count: number;
	errors: number;
	total: number;
	buckets: number[];
}

export const bucketOf = (duration: number) => {
	const i = BOUNDS.findIndex((bound) => duration <= bound);
	return i === -1 ? BOUNDS.length : i;
};

export const rollups = (spans: readonly SpanRow[]): Rollup[] => {
	const byKey = new Map<string, Rollup>();
	for (const span of spans) {
		if (!rolledUp(span)) continue;
		const hour = Math.floor(span.start / HOUR) * HOUR;
		const key = `${hour}\n${span.app}\n${span.name}`;
		let rollup = byKey.get(key);
		if (!rollup)
			byKey.set(
				key,
				(rollup = {
					hour,
					app: span.app,
					name: span.name,
					count: 0,
					errors: 0,
					total: 0,
					buckets: BOUNDS.map(() => 0).concat(0),
				}),
			);
		rollup.count++;
		if (span.error) rollup.errors++;
		rollup.total += span.duration;
		rollup.buckets[bucketOf(span.duration)]!++;
	}
	return [...byKey.values()];
};

/** Adds rollups to the stored ones, each in one statement, so batches arriving together all count. */
export const recordRollups = (connection: DbConnection, list: readonly Rollup[]) =>
	list.length === 0 ? Effect.void : connection.atomic(rollupStatements(connection, list));

/** The stored buckets plus the new ones, each added to the one in its place. */
const mergedBuckets = (connection: Pick<DbConnection, "dialect">) =>
	connection.dialect === "postgres"
		? `(SELECT array_to_json(array_agg(n ORDER BY k))::text FROM (
		SELECT k, SUM(v::numeric) AS n FROM (
			SELECT k, v FROM jsonb_array_elements_text(rollups.buckets::jsonb) WITH ORDINALITY AS a(v, k)
			UNION ALL SELECT k, v FROM jsonb_array_elements_text(excluded.buckets::jsonb) WITH ORDINALITY AS b(v, k)
		) AS u
		GROUP BY k
	) AS s)`
		: `(SELECT json_group_array(n) FROM (
		SELECT SUM(value) AS n FROM (
			SELECT key, value FROM json_each(rollups.buckets)
			UNION ALL SELECT key, value FROM json_each(excluded.buckets)
		)
		GROUP BY key ORDER BY key
	))`;

const rollupStatements = (
	connection: Pick<DbConnection, "dialect">,
	list: readonly Rollup[],
): SqlStatement[] =>
	list.map((r) => ({
		sql: `INSERT INTO rollups (hour, app, name, count, errors, total, buckets) VALUES (?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (hour, app, name) DO UPDATE SET
	count = rollups.count + excluded.count,
	errors = rollups.errors + excluded.errors,
	total = rollups.total + excluded.total,
	buckets = ${mergedBuckets(connection)}`,
		params: [r.hour, r.app, r.name, r.count, r.errors, r.total, JSON.stringify(r.buckets)],
	}));

/** One batch from an App: exceptions and rollups from every span, the sampled rest to the store, once however often it is sent. */
export const ingest = (
	connection: DbConnection,
	store: Store,
	settings: Settings,
	batch: {
		/** The request's {@link batchKey}, which a retry repeats though rows read from it may not. */
		readonly key?: string;
		readonly spans?: readonly SpanRow[];
		readonly logs?: readonly LogRow[];
		readonly metrics?: readonly MetricRow[];
	},
) =>
	Effect.gen(function* () {
		const spans = batch.spans ?? [];
		const counts = [
			...exceptionStatements(
				connection,
				occurrences(spans).map((o) => bounded(o)),
			),
			...rollupStatements(connection, rollups(spans)),
		];
		if (counts.length) {
			// A batch sent again, as an exporter retries one whose answer it lost, counts once.
			// The key goes in with the counts, so a copy arriving at once fails on it instead.
			const key = batch.key ?? (yield* batchKey(spans));
			const seen = yield* query(connection, "SELECT 1 FROM counted_batches WHERE key = ?", [key]);
			if (seen.length === 0)
				yield* connection.atomic([
					{
						sql: "INSERT INTO counted_batches (key, time) VALUES (?, ?)",
						params: [key, Date.now()],
					},
					...counts,
				]);
		}
		const kept = sample(spans, settings);
		const traces = new Set(kept.map((s) => s.traceId));
		yield* store.write({
			...(batch.key === undefined ? {} : { key: batch.key }),
			spans: kept,
			logs: sampleLogs(batch.logs ?? [], traces, settings),
			metrics: batch.metrics ?? [],
		});
	});

/**
 * Deletes rollups past their retention, and raw rows past theirs. An
 * Exception group last seen before the rollups' retention goes with them,
 * and a browser's group, which anyone can open, with the raw rows.
 */
export const expire = (
	connection: DbConnection,
	store: Store,
	retain: { readonly rawMs: number; readonly rollupsMs: number },
	now = Date.now(),
) =>
	Effect.andThen(
		store.expire(now - retain.rawMs),
		connection.atomic([
			{ sql: "DELETE FROM rollups WHERE hour < ?", params: [now - retain.rollupsMs] },
			{
				sql: "DELETE FROM exception_groups WHERE last_seen < ?",
				params: [now - retain.rollupsMs],
			},
			{
				sql: `DELETE FROM exception_groups WHERE ${IS_CLIENT} AND last_seen < ?`,
				params: [now - retain.rawMs],
			},
			{ sql: "DELETE FROM counted_batches WHERE time < ?", params: [now - KEY_MS] },
			{ sql: "DELETE FROM exception_traces WHERE time < ?", params: [now - KEY_MS] },
		]),
	);
