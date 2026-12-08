import { D1Client } from "@effect/sql-d1";
import { SqliteClient } from "@effect/sql-sqlite-do";
import { Effect, Redacted, type Scope } from "effect";
import { Reactivity } from "effect/reactivity";
import type { ManifestDb } from "spacefn";
import {
	libsqlFromConfig,
	postgres,
	postgresFromConfig,
	CHANGES,
	changesOf,
	transactional,
	type DbConnection,
	type Unchecked,
} from "spacefn/internal/runtime";

import { binding, type WorkerEnv } from "./bindings.ts";

/**
 * A D1 database. D1 has no transactions, so atomic work runs as one batch: a
 * statement that counts its changes is followed by `SELECT changes()` in it.
 */
export const d1 = (db: D1Database): Effect.Effect<DbConnection, never, Scope.Scope> =>
	Effect.gen(function* () {
		const client = yield* D1Client.make({ db });
		return {
			dialect: "sqlite",
			sql: client,
			atomic: (statements) =>
				Effect.gen(function* () {
					const sent = statements.flatMap((s) => (s.count ? [s, CHANGES] : [s]));
					const results = yield* client.batch(
						sent.map((s) => client.unsafe<Record<string, unknown>>(s.sql, s.params ?? [])),
					);
					let at = 0;
					return statements.map((s) => {
						const rows = results[at++] as readonly Record<string, unknown>[];
						return s.count ? changesOf(results[at++] as readonly Record<string, unknown>[]) : rows;
					});
				}),
		} satisfies DbConnection;
	}).pipe(Effect.provide(Reactivity.layer));

/** DO SQLite binds no booleans, so a Model's `true` goes in as `1`, as D1 and libSQL store it. */
const bitBooleans = (storage: DurableObjectStorage): DurableObjectStorage => {
	const sql = storage.sql;
	const exec: SqlStorage["exec"] = (query, ...params) =>
		sql.exec(query, ...params.map((p) => (typeof p === "boolean" ? Number(p) : p)));
	const own = <T extends object>(target: T, key: PropertyKey) => {
		const value = Reflect.get(target, key);
		return typeof value === "function" ? value.bind(target) : value;
	};
	const wrapped = new Proxy(sql, { get: (s, k) => (k === "exec" ? exec : own(s, k)) });
	return new Proxy(storage, { get: (s, k) => (k === "sql" ? wrapped : own(s, k)) });
};

/**
 * SQLite inside a Durable Object. Use it in the object's constructor:
 * `MainDb.layer(durableObjectSql(ctx.storage))`. It goes through `storage`, so
 * transactions (and so migrations) work.
 */
export const durableObjectSql = (
	storage: DurableObjectStorage,
): Effect.Effect<DbConnection, never, Scope.Scope> =>
	SqliteClient.make({ storage: bitBooleans(storage) }).pipe(
		Effect.map(transactional),
		Effect.provide(Reactivity.layer),
	);

/**
 * How the Worker reaches each database of the manifest: D1 by its binding,
 * libSQL by `<BINDING>_URL`, Postgres through its Hyperdrive binding (or
 * `<BINDING>_URL` when the deploy made none).
 * Durable Object databases are left to their objects.
 */
export const connectFor =
	(env: WorkerEnv) =>
	(db: Unchecked<ManifestDb>): Effect.Effect<DbConnection, unknown, Scope.Scope> | undefined => {
		switch (db.driver) {
			case "d1":
				return Effect.suspend(() => d1(binding<D1Database>(env, db.binding, "D1")));
			case "libsql":
				return libsqlFromConfig(db.binding);
			case "durable-object":
				return undefined;
			// A Worker's socket can't outlive the request that opened it, so no pool here; Hyperdrive pools behind it.
			case "postgres":
				if (env[db.binding] === undefined) return postgresFromConfig(db.binding, { pool: false });
				return Effect.suspend(() =>
					postgres({
						url: Redacted.make(binding<Hyperdrive>(env, db.binding, "Hyperdrive").connectionString),
						pool: false,
					}),
				);
		}
	};
