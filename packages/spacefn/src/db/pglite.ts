import { Config, Effect, Option, type Scope } from "effect";
import { Reactivity } from "effect/reactivity";
import type { SqlError } from "effect/sql";

import { transactional, type DbConnection } from "./connection.ts";
import { postgresFromConfig, textParsers, type PostgresOptions } from "./postgres.ts";

/**
 * An in-process Postgres on pglite (WASM), loaded only when it opens: the
 * memory Platform's Postgres, and a local one with a `dataDir`.
 */
export const pglite = (
	options: { readonly dataDir?: string } = {},
): Effect.Effect<DbConnection, SqlError.SqlError, Scope.Scope> =>
	Effect.gen(function* () {
		const { PgliteClient } = yield* Effect.promise(() => import("@effect/sql-pglite"));
		const sql = yield* PgliteClient.make({
			...(options.dataDir ? { dataDir: options.dataDir } : {}),
			parsers: textParsers,
		} as never);
		return transactional(sql, "postgres");
	}).pipe(Effect.provide(Reactivity.layer));

/**
 * The key of a database's URL on Bun, as Laravel Cloud names them:
 * `DATABASE_URL` for `main`, `DATABASE_URL_<NAME>` for another
 * (`DATABASE_URL_ANALYTICS`).
 */
export const databaseUrlKey = (name: string): string =>
	name === "main" ? "DATABASE_URL" : `DATABASE_URL_${name.replaceAll("-", "_").toUpperCase()}`;

/**
 * A Postgres database on Bun: the server at {@link databaseUrlKey}, tuned by
 * `<BINDING>_POOL_MAX` and the rest, or pglite when the key is unset, so local
 * work needs no server. `localDir` gives pglite's folder, made, and runs only
 * then.
 */
export const postgresOrPglite = (
	db: { readonly name: string; readonly binding: string },
	localDir: Effect.Effect<string>,
	options: Omit<PostgresOptions, "url"> = {},
): Effect.Effect<DbConnection, SqlError.SqlError | Config.ConfigError, Scope.Scope> =>
	Effect.gen(function* () {
		const key = databaseUrlKey(db.name);
		const url = yield* Config.option(Config.String(key));
		return Option.isSome(url) && url.value !== ""
			? yield* postgresFromConfig(db.binding, options, key)
			: yield* pglite({ dataDir: yield* localDir });
	});
