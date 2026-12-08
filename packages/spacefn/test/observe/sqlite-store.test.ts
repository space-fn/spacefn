// The SQLite Telemetry store, Observe's own Database, against the contract every store keeps.
import { SqliteClient } from "@effect/sql-sqlite-node";
import { describe } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Reactivity } from "effect/reactivity";
import { SqlClient } from "effect/sql";

import { transactional, type DbConnection } from "../../src/db/connection.ts";
import { migrations } from "../../src/observe/db.ts";
import { sqliteStore } from "../../src/observe/store.ts";
import { storeContract } from "./store-contract.ts";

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

describe("sqliteStore", () => {
	storeContract((body) => withObserveDb((db) => body(sqliteStore(db))), { expires: true });
});
