// A fresh Observe Database for a test, with the real migrations: in-memory
// SQLite, or PGlite with the migrations' Postgres form.
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer } from "effect";
import { Reactivity } from "effect/reactivity";
import { SqlClient } from "effect/sql";

import { transactional, type DbConnection, type DbDialect } from "../../src/db/connection.ts";
import { applyMigrations } from "../../src/db/migrate.ts";
import { pglite } from "../../src/db/pglite.ts";
import { migrations } from "../../src/observe/db.ts";

/** The dialects Observe's Database runs on. */
export const DIALECTS: readonly DbDialect[] = ["sqlite", "postgres"];

/** A fresh Database with Observe's migrations, for `body`. */
export const withObserveDb = <A, E>(
	body: (db: DbConnection) => Effect.Effect<A, E>,
	dialect: DbDialect = "sqlite",
) =>
	dialect === "postgres"
		? Effect.scoped(
				Effect.gen(function* () {
					const db = yield* pglite();
					yield* applyMigrations(db, migrations);
					return yield* body(db);
				}),
			).pipe(Effect.orDie)
		: Effect.gen(function* () {
				const db = transactional(yield* SqlClient.SqlClient);
				yield* applyMigrations(db, migrations);
				return yield* body(db);
			}).pipe(
				Effect.orDie,
				Effect.provide(
					SqliteClient.layer({ filename: ":memory:" }).pipe(Layer.provide(Reactivity.layer)),
				),
			);

/** {@link withObserveDb} on `dialect`. */
export const observeDbOn =
	(dialect: DbDialect) =>
	<A, E>(body: (db: DbConnection) => Effect.Effect<A, E>) =>
		withObserveDb(body, dialect);
