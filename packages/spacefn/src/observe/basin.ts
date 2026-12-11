// The Basin Telemetry store, on Cloudflare: rows go to a Pipeline per table, which
// writes them to Iceberg tables on R2; reads go to R2 SQL over its HTTP API.
// `space deploy` creates the bucket, catalog, Pipelines and tokens (infra/cloudflare.ts).
import { Config, Context, Effect, Option } from "effect";

import { SpaceError } from "../http/errors.ts";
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

/** A Pipelines binding: `send` queues records for the Pipeline's sink. */
export interface PipelineBinding {
	readonly send: (records: readonly Record<string, unknown>[]) => Promise<void>;
}

/** The Worker's bindings, one Pipeline per table. */
export const BASIN_BINDINGS = {
	spans: "OBSERVE_SPANS",
	logs: "OBSERVE_LOGS",
	metrics: "OBSERVE_METRICS",
} as const;

/** A column of a Pipeline's stream, and of the Iceberg table its sink writes. */
export interface BasinField {
	readonly name: string;
	readonly type: "int32" | "int64" | "float64" | "string";
	readonly required?: boolean;
}

const text = (name: string, required = false): BasinField => ({ name, type: "string", required });
/** Times are milliseconds since the epoch, as in Observe's Database, so a window compares numbers. */
const millis = (name: string): BasinField => ({ name, type: "int64", required: true });

/** Each table's columns, as its stream takes them: the store's columns, typed. */
export const BASIN_FIELDS: { readonly [K in keyof typeof BASIN_BINDINGS]: readonly BasinField[] } =
	{
		spans: [
			text("trace_id", true),
			text("span_id", true),
			text("parent_id"),
			text("app", true),
			text("platform", true),
			text("name", true),
			{ name: "kind", type: "int32", required: true },
			millis("start"),
			{ name: "duration", type: "float64", required: true },
			{ name: "error", type: "int32", required: true },
			text("error_type"),
			text("error_message"),
			text("stack"),
			text("attributes", true),
		],
		logs: [
			millis("time"),
			text("app", true),
			text("platform", true),
			text("level", true),
			text("message", true),
			text("trace_id"),
			text("span_id"),
			text("attributes", true),
		],
		metrics: [
			millis("time"),
			text("app", true),
			text("platform", true),
			text("name", true),
			text("kind", true),
			// A point with no value is NaN, which JSON sends as null.
			{ name: "value", type: "float64" },
			{ name: "count", type: "float64", required: true },
			text("attributes", true),
		],
	};

/** The namespace Observe's tables are in, unless OBSERVE_NAMESPACE says another. */
export const BASIN_NAMESPACE = "observe";

/** The variables R2 SQL is read with. */
export const BASIN_VARIABLES = {
	account: "CLOUDFLARE_ACCOUNT_ID",
	bucket: "OBSERVE_BUCKET",
	token: "OBSERVE_R2_SQL_TOKEN",
	namespace: "OBSERVE_NAMESPACE",
} as const;

/**
 * The Worker's Pipeline bindings, which the Cloudflare Platform provides; a
 * missing one is `undefined`.
 */
export class BasinPipelines extends Context.Service<
	BasinPipelines,
	{ readonly [K in keyof typeof BASIN_BINDINGS]?: PipelineBinding | undefined }
>()("spacefn/observe/BasinPipelines") {}

/** The Pipeline bindings in a Worker's `env`. */
export const pipelinesOf = (env: Readonly<Record<string, unknown>>) => {
	const pipeline = (name: string) => {
		const value = env[name] as PipelineBinding | undefined;
		return typeof value?.send === "function" ? value : undefined;
	};
	return {
		spans: pipeline(BASIN_BINDINGS.spans),
		logs: pipeline(BASIN_BINDINGS.logs),
		metrics: pipeline(BASIN_BINDINGS.metrics),
	};
};

export interface BasinOptions {
	readonly pipelines: { readonly [K in keyof typeof BASIN_BINDINGS]: PipelineBinding };
	readonly account: string;
	readonly bucket: string;
	readonly token: string;
	/** The Iceberg namespace the tables are in. Default: `observe`. */
	readonly namespace?: string | undefined;
	readonly fetch?: (...args: Parameters<typeof fetch>) => Promise<Response>;
}

/** R2 SQL's values are inline, as ClickHouse's are. */
/** How many of the latest rows a search on Basin reads to find its matches. */
const SEARCH_SCAN = 5000;

const quote = (value: string | number | null | undefined) =>
	value === null || value === undefined
		? "NULL"
		: typeof value === "number"
			? String(value)
			: `'${value.replace(/'/g, "''")}'`;

const rowsOf = (body: unknown): Record<string, unknown>[] => {
	const result = (body as { result?: { rows?: unknown } } | undefined)?.result;
	return Array.isArray(result?.rows) ? (result.rows as Record<string, unknown>[]) : [];
};

/** A Basin store: writes through `pipelines`, reads with R2 SQL. */
export const basin = (options: BasinOptions): Store => {
	const namespace = options.namespace ?? BASIN_NAMESPACE;
	const send = (
		table: keyof typeof BASIN_BINDINGS,
		columns: readonly string[],
		rows: unknown[][],
	) =>
		rows.length === 0
			? Effect.void
			: Effect.tryPromise({
					try: () =>
						options.pipelines[table].send(
							rows.map((row) => Object.fromEntries(columns.map((c, i) => [c, row[i]]))),
						),
					catch: (cause) =>
						new SpaceError({
							code: "OBSERVE_BASIN",
							message: `Basin: ${cause instanceof Error ? cause.message : String(cause)}`,
							hint: `Check the Worker's ${BASIN_BINDINGS[table]} Pipeline binding.`,
						}),
				});
	const select = <A>(
		table: string,
		time: string,
		filter: Parameters<typeof whereOf>[1],
		of: (row: Record<string, unknown>) => A,
		searchOf?: (row: A) => string,
		identity?: (row: Record<string, unknown>) => string,
	) => {
		const { where, params } = whereOf(time, filter);
		let i = 0;
		const limit = Number(filter.limit ?? 500);
		// R2 SQL has no substring search, so a search reads more rows and filters them here.
		const scan = filter.search && searchOf ? Math.max(limit, SEARCH_SCAN) : limit;
		const sql = `SELECT * FROM ${namespace}.${table} WHERE ${where.replace(/\?/g, () => quote(params[i++] as string | number | null))} ORDER BY ${time} DESC LIMIT ${scan}`;
		return Effect.tryPromise({
			try: async () => {
				const response = await (options.fetch ?? fetch)(
					`https://api.sql.cloudflarestorage.com/api/v1/accounts/${options.account}/r2-sql/query/${options.bucket}`,
					{
						method: "POST",
						headers: {
							authorization: `Bearer ${options.token}`,
							"content-type": "application/json",
						},
						body: JSON.stringify({ query: sql }),
					},
				);
				if (!response.ok)
					throw new Error((await response.text()).trim() || `HTTP ${response.status}`);
				return rowsOf(await response.json());
			},
			catch: (cause) =>
				new SpaceError({
					code: "OBSERVE_BASIN",
					message: `R2 SQL: ${cause instanceof Error ? cause.message : String(cause)}`,
					hint: `Check ${BASIN_VARIABLES.account}, ${BASIN_VARIABLES.bucket} and ${BASIN_VARIABLES.token}.`,
				}),
		}).pipe(
			Effect.map((rows) => {
				const seen = new Set<string>();
				const found = (
					identity
						? rows.filter((row) => !seen.has(identity(row)) && seen.add(identity(row)))
						: rows
				).map(of);
				const needle = filter.search?.toLowerCase();
				return needle && searchOf
					? found.filter((row) => searchOf(row).toLowerCase().includes(needle)).slice(0, limit)
					: found;
			}),
		);
	};
	return {
		name: "basin",
		write: ({ spans, logs, metrics }) =>
			Effect.all(
				[
					send("spans", SPAN_COLUMNS, spans.map(spanValues)),
					send("logs", LOG_COLUMNS, logs.map(logValues)),
					send("metrics", METRIC_COLUMNS, metrics.map(metricValues)),
				],
				{ discard: true, concurrency: "unbounded" },
			),
		// Pipelines deliver at least once and can't be told a batch is one sent again, so a
		// repeat is dropped as it is read: a span by its ids, a metric point by its series
		// and time. Two logs alike may be two lines logged, so a repeated log stays.
		spans: (filter) =>
			select(
				"spans",
				"start",
				filter,
				spanOf,
				(row) => row.name,
				(row) => `${String(row.trace_id)}/${String(row.span_id)}`,
			),
		logs: (filter) => select("logs", "time", filter, logOf, (row) => row.message),
		metrics: (filter) =>
			select("metrics", "time", filter, metricOf, undefined, (row) => JSON.stringify(row)),
		// Not done yet: R2 SQL can't delete, and nothing sets the tables' snapshot
		// expiry, so on Basin raw rows stay until the bucket's own lifecycle
		// removes them. `retain.raw` says so.
		expire: () => Effect.void,
	};
};

const optional = (name: string) =>
	Effect.orDie(Effect.map(Config.String(name).pipe(Config.option), Option.getOrUndefined));

/**
 * The Basin store from the Worker's Pipelines and variables, or `undefined` when it lacks the
 * Pipeline bindings or R2 SQL's variables, so Observe falls back to its Database.
 */
export const basinStore: Effect.Effect<Store | undefined> = Effect.gen(function* () {
	const pipelines = yield* Effect.serviceOption(BasinPipelines);
	if (Option.isNone(pipelines)) return undefined;
	const { spans, logs, metrics } = pipelines.value;
	const account = yield* optional(BASIN_VARIABLES.account);
	const bucket = yield* optional(BASIN_VARIABLES.bucket);
	const token = yield* optional(BASIN_VARIABLES.token);
	if (!spans || !logs || !metrics || !account || !bucket || !token) return undefined;
	const namespace = yield* optional(BASIN_VARIABLES.namespace);
	return basin({ pipelines: { spans, logs, metrics }, account, bucket, token, namespace });
});
