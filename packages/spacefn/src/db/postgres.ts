import { Config, Duration, Effect, Redacted, Result, type Scope } from "effect";
import { Reactivity } from "effect/reactivity";
import { SqlClient, type SqlError } from "effect/sql";

import type { DurationInput } from "../duration.ts";
import { transactional, type DbConnection } from "./connection.ts";

/**
 * Postgres type ids whose values come back in the shape SQLite gives them, so
 * a Model or a `.sql` query reads the same row on either dialect: `int8` as a
 * number, `numeric` as a number, timestamps as ISO strings, `json`/`jsonb`
 * as JSON text.
 */
const OID = {
	int8: 20,
	json: 114,
	timestamp: 1114,
	timestamptz: 1184,
	numeric: 1700,
	jsonb: 3802,
} as const;

/** `BIGSERIAL` ids as numbers; past 2^53 they stay exact as a string. */
const int8 = (value: bigint): number | string =>
	value <= BigInt(Number.MAX_SAFE_INTEGER) && value >= BigInt(Number.MIN_SAFE_INTEGER)
		? Number(value)
		: value.toString();

/**
 * A `decimal` column as a number, as SQLite gives it. One with more digits than
 * a number holds (15) stays exact as a string.
 */
const numeric = (text: string): number | string =>
	text.replace(/\D/g, "").replace(/^0+/, "").length <= 15 ? Number(text) : text;

/** Postgres' two timestamps without a date, which come back as it writes them. */
const INFINITE = ["infinity", "-infinity"];
const INT64 = { max: 2n ** 63n - 1n, min: -(2n ** 63n) };

/** The binary timestamp that is `infinity` or `-infinity`. */
const infinite = (bytes: Uint8Array): string | undefined => {
	if (bytes.length !== 8) return undefined;
	const micros = new DataView(bytes.buffer, bytes.byteOffset, 8).getBigInt64(0);
	return micros === INT64.max ? "infinity" : micros === INT64.min ? "-infinity" : undefined;
};

const iso = (date: Date): string =>
	Number.isNaN(date.getTime()) ? String(date) : date.toISOString();

/** Text-format values, as pglite parses them (`./pglite.ts`). */
export const textParsers: Readonly<Record<number, (text: string) => unknown>> = {
	[OID.int8]: (text) => int8(BigInt(text)),
	[OID.json]: (text) => text,
	[OID.jsonb]: (text) => text,
	[OID.numeric]: numeric,
	// `2026-12-04 11:21:47.413+00` → `2026-12-04T11:21:47.413Z`
	[OID.timestamptz]: (text) =>
		INFINITE.includes(text)
			? text
			: iso(new Date(text.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00"))),
	[OID.timestamp]: (text) =>
		INFINITE.includes(text) ? text : iso(new Date(`${text.replace(" ", "T")}Z`)),
};

export interface PostgresOptions {
	/** `postgres://user:password@host:5432/db`, e.g. Neon, Supabase or a container. */
	readonly url: Redacted.Redacted;
	/** At most this many connections. Default 10. */
	readonly maxConnections?: number | undefined;
	/**
	 * `false` keeps no connections: each statement, and each transaction, opens
	 * its own and closes it when done. For Workers, where a socket belongs to
	 * the request that opened it and hangs the next one that touches it; put a
	 * pooler such as Hyperdrive in front, so opening one is cheap.
	 */
	readonly pool?: boolean | undefined;
	/**
	 * `true` refuses a server without TLS; `false` connects in plain text. Left
	 * out, the URL's `sslmode` decides, and a URL without one gets `prefer`:
	 * TLS with a checked certificate, plain text only when the server has no TLS.
	 * Someone who can change the traffic can still force plain text under
	 * `prefer`, so give a database across a public network `true` or
	 * `sslmode=require`.
	 */
	readonly ssl?: boolean | undefined;
	/**
	 * How long one statement of a Model or query file may take before it fails
	 * with a `StatementTimeoutError` and is cancelled. Default 30 seconds;
	 * `false` for no limit. A migration has none.
	 */
	readonly timeout?: DurationInput | false | undefined;
	/** A pooled connection unused this long is closed. Default 1 minute. */
	readonly idleTimeout?: DurationInput | undefined;
	/** A pooled connection is replaced once this old. Default: never. */
	readonly maxLifetime?: DurationInput | undefined;
	/**
	 * `false` sends no named prepared statements, for a pooler that gives each
	 * transaction another server connection (PgBouncer in transaction mode).
	 */
	readonly prepare?: boolean | undefined;
}

/** The statement limit of a Postgres database without a `timeout` of its own. */
export const DEFAULT_TIMEOUT = Duration.seconds(30);

/** `url`, asking for TLS when the server has it unless the URL or `ssl` already says. */
export const withTls = (url: Redacted.Redacted, ssl: boolean | undefined): Redacted.Redacted => {
	const value = Redacted.value(url);
	if (ssl !== undefined || /[?&]sslmode=/.test(value)) return url;
	return Redacted.make(`${value}${value.includes("?") ? "&" : "?"}sslmode=prefer`);
};

/**
 * Neon's pooled host (`ep-…-pooler.…`), PgBouncer in transaction mode: the next
 * statement may land on another server connection, which never saw the named
 * prepared statement.
 */
export const isPooler = (url: Redacted.Redacted): boolean => {
	try {
		return new URL(Redacted.value(url)).hostname.split(".")[0]!.endsWith("-pooler");
	} catch {
		return false;
	}
};

/**
 * A Postgres database over the wire protocol (`@effect/sql-pg`, loaded only
 * when one opens). It runs on Node, Bun and Workers through
 * `nodejs_compat` sockets. Closed when the scope closes.
 */
export const postgres = (
	options: PostgresOptions,
): Effect.Effect<DbConnection, SqlError.SqlError, Scope.Scope> =>
	Effect.gen(function* () {
		const [PgClient, PgTypes] = yield* Effect.promise(() =>
			Promise.all([import("@effect/sql-pg/PgClient"), import("@effect/sql-pg/PgTypes")]),
		);
		const types = PgTypes.makeRegistry();
		const mapped =
			<A>(oid: number, f: (value: any) => A) =>
			(bytes: Uint8Array) =>
				Result.map(PgTypes.decode(bytes, oid, 1), f);
		types.register(OID.int8, {
			decode: mapped(OID.int8, int8),
			encode: (value: number | string) => PgTypes.encode(BigInt(value), OID.int8),
		});
		types.register(OID.numeric, {
			decode: mapped(OID.numeric, numeric),
			encode: (value: number | string) => PgTypes.encode(String(value), OID.numeric),
		});
		for (const oid of [OID.timestamp, OID.timestamptz]) {
			const finite = mapped(oid, iso);
			types.register(oid, {
				decode: (bytes) => {
					const end = infinite(bytes);
					return end === undefined ? finite(bytes) : Result.succeed(end);
				},
				encode: (value: string) =>
					PgTypes.encode(
						value === "infinity"
							? Number.POSITIVE_INFINITY
							: value === "-infinity"
								? Number.NEGATIVE_INFINITY
								: new Date(value),
						oid,
					),
			});
		}
		// Binary jsonb is a version byte, then the JSON text; json is the text.
		const text = new TextDecoder();
		for (const [oid, skip] of [
			[OID.json, 0],
			[OID.jsonb, 1],
		] as const)
			types.register(oid, {
				decode: (bytes) => Result.succeed(text.decode(bytes.subarray(skip))),
				encode: (value: string) => PgTypes.encode(JSON.parse(value), oid),
			});
		const url = withTls(options.url, options.ssl);
		const prepare = options.prepare ?? (isPooler(url) ? false : undefined);
		const connection = { url, types, ssl: options.ssl, prepare };
		const timeout =
			options.timeout === false
				? undefined
				: options.timeout === undefined
					? DEFAULT_TIMEOUT
					: Duration.fromInputUnsafe(options.timeout);
		if (options.pool === false) {
			// One connection, closed with the scope of the statement or transaction it serves.
			const reactivity = yield* Reactivity.Reactivity;
			const one = PgClient.makeClient(connection).pipe(
				Effect.flatMap((client) => client.reserve),
				Effect.provideService(Reactivity.Reactivity, reactivity),
			);
			const sql = yield* SqlClient.make({
				driver: "pg",
				acquirer: one,
				transactionAcquirer: one,
				compiler: PgClient.makeCompiler(),
				spanAttributes: [["db.system.name", "postgresql"]],
				releaseSavepoint: (name) => `RELEASE SAVEPOINT ${name}`,
			});
			return transactional(sql, "postgres", { timeout });
		}
		const sql = yield* PgClient.make({
			...connection,
			maxConnections: options.maxConnections,
			idleTimeout: options.idleTimeout,
			connectionTTL: options.maxLifetime,
		});
		return transactional(sql, "postgres", { timeout });
	}).pipe(Effect.provide(Reactivity.layer));

const optional = <A>(config: Config.Config<A>) =>
	Effect.gen(function* () {
		const value = yield* Config.option(config);
		return value._tag === "Some" ? value.value : undefined;
	});

/**
 * A Postgres database configured by `<BINDING>_URL` (or `urlKey`), e.g. `DB_SHOP_URL` for the
 * `shop` database. Beside it, each optional and over `options`:
 *
 * - `<BINDING>_POOL_MAX`: at most this many connections
 * - `<BINDING>_QUERY_TIMEOUT`: a statement's limit (`10 seconds`), or `off`
 * - `<BINDING>_IDLE_TIMEOUT`, `<BINDING>_MAX_LIFETIME`: when a pooled connection closes
 * - `<BINDING>_PREPARE`: `false` behind PgBouncer in transaction mode
 * - `<BINDING>_SSL`: `true` refuses a server without TLS
 */
export const postgresFromConfig = (
	binding: string,
	options: Omit<PostgresOptions, "url"> = {},
	/** The key of the URL, when it isn't `<BINDING>_URL`. */
	urlKey = `${binding}_URL`,
): Effect.Effect<DbConnection, SqlError.SqlError | Config.ConfigError, Scope.Scope> =>
	Effect.gen(function* () {
		const url = yield* Config.Redacted(urlKey);
		const timeout = yield* optional(Config.String(`${binding}_QUERY_TIMEOUT`));
		return yield* postgres({
			...options,
			url,
			maxConnections:
				(yield* optional(Config.Int(`${binding}_POOL_MAX`))) ?? options.maxConnections,
			timeout:
				timeout === undefined
					? options.timeout
					: timeout === "off" || timeout === "false"
						? false
						: yield* Config.Duration(`${binding}_QUERY_TIMEOUT`),
			idleTimeout:
				(yield* optional(Config.Duration(`${binding}_IDLE_TIMEOUT`))) ?? options.idleTimeout,
			maxLifetime:
				(yield* optional(Config.Duration(`${binding}_MAX_LIFETIME`))) ?? options.maxLifetime,
			prepare: (yield* optional(Config.Boolean(`${binding}_PREPARE`))) ?? options.prepare,
			ssl: (yield* optional(Config.Boolean(`${binding}_SSL`))) ?? options.ssl,
		});
	});
