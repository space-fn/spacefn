// A fresh in-memory Observe Database for a test, with the real migrations.
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer } from "effect";
import { Reactivity } from "effect/reactivity";
import { SqlClient } from "effect/sql";

import { transactional, type DbConnection } from "../../src/db/connection.ts";
import { migrations } from "../../src/observe/db.ts";

/** A fresh in-memory Database with Observe's migrations, for `body`. */
export const withObserveDb = <A, E>(body: (db: DbConnection) => Effect.Effect<A, E>) =>
	Effect.gen(function* () {
		const db = transactional(yield* SqlClient.SqlClient);
		yield* db.atomic(
			migrations.flatMap((m) =>
				m.sql
					.split(/;\s*(?:\n|$)/)
					.filter((sql) => sql.trim())
					.map((sql) => ({ sql })),
			),
		);
		return yield* body(db);
	}).pipe(
		Effect.provide(
			SqliteClient.layer({ filename: ":memory:" }).pipe(Layer.provide(Reactivity.layer)),
		),
	);
