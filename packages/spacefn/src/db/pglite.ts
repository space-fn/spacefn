import { Effect, type Scope } from "effect";
import { Reactivity } from "effect/reactivity";
import type { SqlError } from "effect/sql";

import { transactional, type DbConnection } from "./connection.ts";
import { textParsers } from "./postgres.ts";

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
