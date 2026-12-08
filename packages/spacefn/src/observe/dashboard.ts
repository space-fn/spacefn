// What the dashboard's Queries and Commands read and change: rollups and Exception
// groups in Observe's Database, raw rows in the Telemetry store.
import { Config, Effect, Option } from "effect";

import { INBOX_PATH } from "../http/inbox-route.ts";
import { buildMime } from "../services/mail/mime.ts";
import { query } from "./db.ts";
import { BOUNDS, HOUR, isRequest, isRoot } from "./ingest.ts";
import type { MetricRow, SpanRow } from "./otlp.ts";
import { ObserveRuntime } from "./service.ts";

export type ExceptionStatus = "open" | "resolved" | "ignored";

/** The longest window a screen reads when nothing shorter bounds it. */
const MAX_HOURS = 366 * 24;

/**
 * Where a window of `hours` starts: at least one hour back, and no further
 * than `maxMs`, since nothing older is kept. A number that isn't one (the
 * dashboard's own inputs are checked, a caller's may not be) reads one hour.
 */
export const windowStart = (hours: number, maxMs = MAX_HOURS * HOUR, now = Date.now()) =>
	now - Math.min(Math.max(1, Number.isFinite(hours) ? hours : 1) * HOUR, maxMs);

const sinceHours = (hours: number) => windowStart(hours);

export { isRequest };

interface RollupRow {
	readonly hour: number;
	readonly app: string;
	readonly name: string;
	readonly count: number;
	readonly errors: number;
	readonly total: number;
	readonly buckets: string;
}

/** The `q` quantile of a histogram over {@link BOUNDS}, linear within the bucket it falls in. */
export const quantile = (buckets: readonly number[], q: number) => {
	const count = buckets.reduce((a, b) => a + b, 0);
	if (count === 0) return 0;
	const target = q * count;
	let seen = 0;
	for (let i = 0; i < buckets.length; i++) {
		const n = buckets[i]!;
		if (n > 0 && seen + n >= target) {
			const low = i === 0 ? 0 : BOUNDS[i - 1]!;
			const high = BOUNDS[i] ?? BOUNDS[BOUNDS.length - 1]!;
			return low + ((high - low) * (target - seen)) / n;
		}
		seen += n;
	}
	return BOUNDS[BOUNDS.length - 1]!;
};

/** Rollup rows summed by app and name, with their percentiles. */
export const summarize = (rows: readonly RollupRow[], key: (row: RollupRow) => string) => {
	const groups = new Map<
		string,
		{ app: string; name: string; count: number; errors: number; total: number; buckets: number[] }
	>();
	for (const row of rows) {
		const k = key(row);
		let group = groups.get(k);
		if (!group)
			groups.set(
				k,
				(group = {
					app: row.app,
					name: row.name,
					count: 0,
					errors: 0,
					total: 0,
					buckets: BOUNDS.map(() => 0).concat(0),
				}),
			);
		group.count += Number(row.count);
		group.errors += Number(row.errors);
		group.total += Number(row.total);
		(JSON.parse(row.buckets) as number[]).forEach((n, i) => (group.buckets[i]! += n));
	}
	return [...groups.values()]
		.map((g) => ({
			app: g.app,
			name: g.name,
			count: g.count,
			errors: g.errors,
			avg: g.count ? g.total / g.count : 0,
			p50: quantile(g.buckets, 0.5),
			p95: quantile(g.buckets, 0.95),
			p99: quantile(g.buckets, 0.99),
		}))
		.toSorted((a, b) => b.count - a.count);
};

const rollupsSince = (hours: number) =>
	Effect.gen(function* () {
		const { connection, info } = yield* ObserveRuntime;
		return yield* query<RollupRow>(connection, "SELECT * FROM rollups WHERE hour >= ?", [
			Math.floor(windowStart(hours, info.rollupsMs) / HOUR) * HOUR,
		]);
	});

export const about = Effect.map(ObserveRuntime, (runtime) => ({
	dev: runtime.dev,
	store: runtime.store.name,
	sample: runtime.dev ? 1 : runtime.info.sample,
	platform: runtime.platform,
	// Opened with the token's cookie, which the dashboard can end.
	token: runtime.token !== undefined && !runtime.access,
}));

export const overview = ({ hours }: { readonly hours: number }) =>
	Effect.gen(function* () {
		const { connection } = yield* ObserveRuntime;
		const rows = yield* rollupsSince(hours);
		const requests = rows.filter((r) => isRequest(r.name));
		const byHour = new Map<number, { hour: number; count: number; errors: number }>();
		for (const r of requests) {
			const h = byHour.get(r.hour) ?? { hour: r.hour, count: 0, errors: 0 };
			h.count += Number(r.count);
			h.errors += Number(r.errors);
			byHour.set(r.hour, h);
		}
		const [open] = yield* query<{ n: number }>(
			connection,
			"SELECT COUNT(*) AS n FROM exception_groups WHERE status = 'open'",
		);
		return {
			apps: summarize(requests, (r) => r.app).map((s) => ({ ...s, name: "" })),
			names: summarize(rows, (r) => `${r.app}\n${r.name}`).slice(0, 50),
			hours: [...byHour.values()].toSorted((a, b) => a.hour - b.hour),
			openExceptions: Number(open?.n ?? 0),
		};
	});

export const requests = (input: {
	readonly hours: number;
	readonly search: string;
	readonly errorsOnly: boolean;
}) =>
	Effect.gen(function* () {
		const { store } = yield* ObserveRuntime;
		const spans = yield* store.spans({
			since: sinceHours(input.hours),
			rootOnly: true,
			errorOnly: input.errorsOnly,
			search: input.search,
			limit: 300,
		});
		return spans.filter((s) => isRequest(s.name)).slice(0, 200);
	});

export const trace = ({ traceId }: { readonly traceId: string }) =>
	Effect.gen(function* () {
		const { store } = yield* ObserveRuntime;
		const [spans, logs] = yield* Effect.all([
			store.spans({ since: 0, traceId, limit: 2000 }),
			store.logs({ since: 0, traceId, limit: 500 }),
		]);
		return {
			spans: spans.toSorted((a, b) => a.start - b.start),
			logs: logs.toSorted((a, b) => a.time - b.time),
		};
	});

export const exceptions = ({ status }: { readonly status: ExceptionStatus }) =>
	Effect.gen(function* () {
		const { connection } = yield* ObserveRuntime;
		const rows = yield* query<{
			fingerprint: string;
			app: string;
			type: string;
			message: string;
			frame: string | null;
			stack: string | null;
			count: number;
			first_seen: number;
			last_seen: number;
			last_trace_id: string | null;
			last_url: string | null;
			status: ExceptionStatus;
		}>(
			connection,
			"SELECT * FROM exception_groups WHERE status = ? ORDER BY last_seen DESC LIMIT 200",
			[status],
		);
		return rows.map((r) => ({
			fingerprint: r.fingerprint,
			app: r.app,
			type: r.type,
			message: r.message,
			frame: r.frame,
			stack: r.stack,
			count: Number(r.count),
			firstSeen: Number(r.first_seen),
			lastSeen: Number(r.last_seen),
			lastTraceId: r.last_trace_id,
			lastUrl: r.last_url ?? null,
			status: r.status,
		}));
	});

export const setExceptionStatus = ({
	fingerprint,
	status,
}: {
	readonly fingerprint: string;
	readonly status: ExceptionStatus;
}) =>
	Effect.gen(function* () {
		const { connection } = yield* ObserveRuntime;
		yield* connection.atomic([
			{
				sql: "UPDATE exception_groups SET status = ? WHERE fingerprint = ?",
				params: [status, fingerprint],
			},
		]);
	});

/** A run of the same statement this many times in one trace is an N+1. */
export const REPEATED = 5;

const statementOf = (span: SpanRow) => {
	const text = span.attributes["db.query.text"];
	return typeof text === "string" ? text : span.name;
};

/**
 * Where a report read from `limit` rows, newest first, begins: `null` when they
 * came in under it and cover the whole window, else the oldest row's time, as
 * the limit cut the ones before it.
 */
export const coversFrom = <A>(rows: readonly A[], limit: number, time: (row: A) => number) =>
	rows.length < limit ? null : rows.reduce((oldest, row) => Math.min(oldest, time(row)), Infinity);

/** The most rows a report over the window reads. */
const REPORT_LIMIT = 5000;

export const sqlQueries = ({ hours }: { readonly hours: number }) =>
	Effect.gen(function* () {
		const { store } = yield* ObserveRuntime;
		const spans = yield* store.spans({
			since: sinceHours(hours),
			namePrefix: "SQL ",
			limit: REPORT_LIMIT,
		});
		const byStatement = new Map<
			string,
			{ statement: string; count: number; errors: number; total: number; max: number }
		>();
		const perTrace = new Map<string, { traceId: string; statement: string; times: number }>();
		for (const span of spans) {
			const statement = statementOf(span);
			const s = byStatement.get(statement) ?? { statement, count: 0, errors: 0, total: 0, max: 0 };
			s.count++;
			if (span.error) s.errors++;
			s.total += span.duration;
			s.max = Math.max(s.max, span.duration);
			byStatement.set(statement, s);
			const key = `${span.traceId}\n${statement}`;
			const t = perTrace.get(key) ?? { traceId: span.traceId, statement, times: 0 };
			t.times++;
			perTrace.set(key, t);
		}
		const repeated = [...perTrace.values()]
			.filter((t) => t.times >= REPEATED)
			.toSorted((a, b) => b.times - a.times)
			.slice(0, 50);
		const roots = repeated.length
			? yield* Effect.forEach(
					[...new Set(repeated.map((r) => r.traceId))],
					(traceId) =>
						Effect.map(
							store.spans({ since: 0, traceId, rootOnly: true, limit: 10 }),
							(found) => [traceId, found.findLast(isRoot)?.name ?? ""] as const,
						),
					{ concurrency: 4 },
				)
			: [];
		const names = new Map(roots);
		return {
			slowest: [...byStatement.values()]
				.map((s) => ({ ...s, avg: s.total / s.count }))
				.toSorted((a, b) => b.total - a.total)
				.slice(0, 100),
			repeated: repeated.map((r) => ({ ...r, request: names.get(r.traceId) ?? "" })),
			coversFrom: coversFrom(spans, REPORT_LIMIT, (span) => span.start),
		};
	});

export const runs = ({
	hours,
	kind,
}: {
	readonly hours: number;
	readonly kind: "Job" | "Schedule" | "Event";
}) =>
	Effect.gen(function* () {
		const { store } = yield* ObserveRuntime;
		const rows = yield* rollupsSince(hours);
		const recent = yield* store.spans({
			since: sinceHours(hours),
			namePrefix: `${kind} `,
			limit: 200,
		});
		return {
			summary: summarize(
				rows.filter((r) => r.name.startsWith(`${kind} `)),
				(r) => `${r.app}\n${r.name}`,
			),
			recent,
		};
	});

const text = (value: unknown) => (typeof value === "string" ? value : "");

interface MailAttachment {
	readonly filename: string;
	readonly contentType: string;
	readonly size: number;
}

/** The `mail.attachments` attribute: a JSON list of names, types and sizes. */
const attachmentsOf = (value: unknown): ReadonlyArray<MailAttachment> => {
	if (typeof value !== "string") return [];
	try {
		const parsed: unknown = JSON.parse(value);
		return Array.isArray(parsed)
			? parsed.filter(
					(a): a is MailAttachment =>
						typeof a?.filename === "string" &&
						typeof a.contentType === "string" &&
						typeof a.size === "number",
				)
			: [];
	} catch {
		return [];
	}
};

/** The Mail spans the Platform's Mail left its message on: `space dev`'s Mail previews. */
export const mails = Effect.gen(function* () {
	const { store, dev } = yield* ObserveRuntime;
	if (!dev) return [];
	const spans = yield* store.spans({ since: sinceHours(24 * 7), namePrefix: "Mail ", limit: 100 });
	return spans
		.filter((s) => typeof s.attributes["mail.html"] === "string")
		.map((s) => ({
			time: s.start,
			app: s.app,
			to: text(s.attributes["mail.to"]),
			cc: text(s.attributes["mail.cc"]),
			subject: text(s.attributes["mail.subject"]),
			html: text(s.attributes["mail.html"]),
			attachments: attachmentsOf(s.attributes["mail.attachments"]),
			traceId: s.traceId,
		}));
});

/** The App `space dev` runs beside Observe, whose Inboxes take the test mail. */
const devAppUrl = Config.String("SPACE_DEV_APP_URL").pipe(Config.option, Effect.orDie);

const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * In `space dev`, a mail to the App's Inboxes, as if it had arrived: the App
 * takes it at its `/_space/inbox` route. Says in a line what the handler did.
 */
export const sendTestMail = (input: {
	readonly to: string;
	readonly from: string;
	readonly subject: string;
	readonly text: string;
}) =>
	Effect.gen(function* () {
		const { dev } = yield* ObserveRuntime;
		const app = Option.getOrUndefined(yield* devAppUrl);
		if (!dev || !app) return "Test mail is only sent in `space dev`.";
		const raw = buildMime({
			to: [input.to],
			from: input.from,
			subject: input.subject,
			html: `<p>${escapeHtml(input.text)}</p>`,
			text: input.text,
		});
		const query = new URLSearchParams({ to: input.to, from: input.from });
		return yield* Effect.tryPromise(async () => {
			const response = await fetch(`${app}${INBOX_PATH}?${query}`, { method: "POST", body: raw });
			if (response.status === 404) return "The App has no Inbox.";
			if (!response.ok) return `The App didn't take it: ${await response.text()}`;
			const { rejected, forwarded } = (await response.json()) as {
				readonly rejected: string | null;
				readonly forwarded: readonly string[];
			};
			if (rejected !== null) return `Rejected: ${rejected}`;
			return forwarded.length
				? `Handled, and forwarded to ${forwarded.join(", ")}.`
				: "Handled. Its trace and logs show what the handler did.";
		}).pipe(Effect.orElseSucceed(() => `The App at ${app} didn't answer.`));
	});

export const logs = (input: {
	readonly hours: number;
	readonly search: string;
	readonly level: string;
}) =>
	Effect.gen(function* () {
		const { store } = yield* ObserveRuntime;
		return yield* store.logs({
			since: sinceHours(input.hours),
			search: input.search,
			level: input.level,
			limit: 300,
		});
	});

export const metrics = ({ hours }: { readonly hours: number }) =>
	Effect.gen(function* () {
		const { store } = yield* ObserveRuntime;
		const rows = yield* store.metrics({ since: sinceHours(hours), limit: REPORT_LIMIT });
		return {
			series: seriesOf(rows),
			coversFrom: coversFrom(rows, REPORT_LIMIT, (row) => row.time),
		};
	});

/** A metric's attributes as one label, its keys in order: `route=/, status=200`. */
const labelsOf = (attributes: MetricRow["attributes"]) =>
	Object.keys(attributes)
		.toSorted()
		.map((key) => {
			const value = attributes[key];
			return `${key}=${typeof value === "string" ? value : JSON.stringify(value)}`;
		})
		.join(", ");

/** The attribute an instance of an App marks its metrics with: Observe keeps it, a series doesn't. */
const INSTANCE = "service.instance.id";

/**
 * Metric rows as series, one per App, name and attributes: a counter per route
 * is a series per route, never one line that jumps between them. Each instance
 * of an App sends its own cumulative totals, so a counter's or histogram's point
 * adds up every instance's latest; a gauge's is the reading itself.
 */
export const seriesOf = (rows: readonly MetricRow[]) => {
	const series = new Map<
		string,
		{
			name: string;
			app: string;
			labels: string;
			kind: string;
			points: { time: number; value: number }[];
			latest: Map<string, { value: number; count: number }>;
		}
	>();
	for (const row of rows.toSorted((a, b) => a.time - b.time)) {
		const { [INSTANCE]: instance, ...attributes } = row.attributes;
		const labels = labelsOf(attributes);
		const key = JSON.stringify([row.app, row.name, labels]);
		let s = series.get(key);
		if (s === undefined) {
			s = { name: row.name, app: row.app, labels, kind: row.kind, points: [], latest: new Map() };
			series.set(key, s);
		}
		let value: number;
		if (row.kind === "gauge") value = row.value;
		else {
			// A point with no reading leaves its instance's last one standing.
			if (!Number.isNaN(row.value))
				s.latest.set(JSON.stringify(instance ?? null), { value: row.value, count: row.count });
			const readings = [...s.latest.values()];
			const total = readings.reduce((sum, r) => sum + r.value, 0);
			const count = readings.reduce((sum, r) => sum + r.count, 0);
			value =
				readings.length === 0
					? Number.NaN
					: row.kind === "histogram" && count
						? total / count
						: total;
		}
		// Instances reporting at one time make one point.
		const last = s.points.at(-1);
		if (last?.time === row.time && row.kind !== "gauge") last.value = value;
		else s.points.push({ time: row.time, value });
	}
	return [...series.values()]
		.map(({ name, app, labels, kind, points }) => ({
			name,
			app,
			labels,
			kind,
			points,
			last: points.at(-1)?.value ?? 0,
		}))
		.toSorted(
			(a, b) => a.name.localeCompare(b.name, "en") || a.labels.localeCompare(b.labels, "en"),
		);
};
