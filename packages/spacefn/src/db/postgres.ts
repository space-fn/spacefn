import { Config, Effect, Result, type Redacted, type Scope } from "effect";
import { Reactivity } from "effect/reactivity";
import { SqlClient, type SqlError } from "effect/sql";

import { transactional, type DbConnection } from "./connection.ts";

/**
 * Postgres type ids whose values come back in the shape SQLite gives them, so
 * a Model or a `.sql` query reads the same row on either dialect: `int8` as a
 * number, timestamps as ISO strings, `json`/`jsonb` as JSON text.
 */
const OID = { int8: 20, json: 114, timestamp: 1114, timestamptz: 1184, jsonb: 3802 } as const;

/** `BIGSERIAL` ids as numbers; past 2^53 they stay exact as a string. */
const int8 = (value: bigint): number | string =>
	value <= BigInt(Number.MAX_SAFE_INTEGER) && value >= BigInt(Number.MIN_SAFE_INTEGER)
		? Number(value)
		: value.toString();

const iso = (date: Date): string =>
	Number.isNaN(date.getTime()) ? String(date) : date.toISOString();

/** Text-format values, as pglite parses them (`./pglite.ts`). */
export const textParsers: Readonly<Record<number, (text: string) => unknown>> = {
	[OID.int8]: (text) => int8(BigInt(text)),
	[OID.json]: (text) => text,
	[OID.jsonb]: (text) => text,
	// `2026-12-04 11:21:47.413+00` → `2026-12-04T11:21:47.413Z`
	[OID.timestamptz]: (text) =>
		iso(new Date(text.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00"))),
	[OID.timestamp]: (text) => iso(new Date(`${text.replace(" ", "T")}Z`)),
};

export interface PostgresOptions {
	/** `postgres://user:password@host:5432/db`, e.g. Neon, Supabase or a container. */
	readonly url: Redacted.Redacted;
	/** At most this many connections. Default 10; a Lambda wants 1 to 5. */
	readonly maxConnections?: number | undefined;
	/**
	 * `false` keeps no connections: each statement, and each transaction, opens
	 * its own and closes it when done. For Workers, where a socket belongs to
	 * the request that opened it and hangs the next one that touches it; put a
	 * pooler such as Hyperdrive in front, so opening one is cheap.
	 */
	readonly pool?: boolean | undefined;
}

/**
 * A Postgres database over the wire protocol (`@effect/sql-pg`, loaded only
 * when one opens). It runs on Node, Bun, Lambda, and Workers through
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
		for (const oid of [OID.timestamp, OID.timestamptz])
			types.register(oid, {
				decode: mapped(oid, iso),
				encode: (value: string) => PgTypes.encode(new Date(value), oid),
			});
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
		if (options.pool === false) {
			// One connection, closed with the scope of the statement or transaction it serves.
			const reactivity = yield* Reactivity.Reactivity;
			const one = PgClient.makeClient({ url: options.url, types }).pipe(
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
			return transactional(sql, "postgres");
		}
		const sql = yield* PgClient.make({
			url: options.url,
			types,
			maxConnections: options.maxConnections,
		});
		return transactional(sql, "postgres");
	}).pipe(Effect.provide(Reactivity.layer));

/** A Postgres database configured by `<BINDING>_URL`, e.g. `DB_SHOP_URL` for the `shop` database. */
export const postgresFromConfig = (
	binding: string,
	options: Omit<PostgresOptions, "url"> = {},
): Effect.Effect<DbConnection, SqlError.SqlError | Config.ConfigError, Scope.Scope> =>
	Effect.flatMap(Config.Redacted(`${binding}_URL`), (url) => postgres({ ...options, url }));
