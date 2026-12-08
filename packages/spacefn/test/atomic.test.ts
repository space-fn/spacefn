import { SqliteClient } from "@effect/sql-sqlite-node";
import { describe, expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, Layer } from "effect";
import { Reactivity } from "effect/reactivity";
import { SqlClient } from "effect/sql";

import { transactional } from "../src/db/connection.ts";
import { database } from "../src/db/database.ts";
import { pglite } from "../src/db/pglite.ts";
import * as Statement from "../src/db/statement.ts";
import { OtherDb, Product, queries, run, ShopDb, type Queries } from "./atomic-shop.ts";

const Sqlite = SqliteClient.layer({ filename: ":memory:" }).pipe(Layer.provide(Reactivity.layer));
const sqlite = Effect.gen(function* () {
	return transactional(yield* SqlClient.SqlClient);
});

describe("atomic", () => {
	it.effect("applies every statement on SQLite, or none", () =>
		run(sqlite, "INTEGER PRIMARY KEY").pipe(Effect.provide(Sqlite)),
	);

	it.effect("dies on a statement of another database", () =>
		Effect.gen(function* () {
			const exit = yield* Effect.exit(
				// @ts-expect-error: OtherDb's statement is not ShopDb's.
				ShopDb.atomic([OtherDb.takeStock.statement({ quantity: 1, productId: 1 })]),
			);
			expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
		}).pipe(Effect.provide(ShopDb.layer(sqlite).pipe(Layer.provide(Sqlite)))),
	);

	it.effect("dies on a bulk write whose query has an order", () =>
		Effect.gen(function* () {
			const exit = yield* Effect.exit(
				ShopDb.atomic([Statement.delete(Product.query().orderBy(Product.stock.asc()))]),
			);
			expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
		}).pipe(Effect.provide(ShopDb.layer(sqlite).pipe(Layer.provide(Sqlite)))),
	);

	it.live(
		"applies every statement on Postgres, or none",
		() => run(pglite(), "SERIAL PRIMARY KEY"),
		30_000,
	);

	it("leaves transaction off a D1 database's class", () => {
		class D1Db extends database<D1Db, Queries, "d1">()({ name: "d1", migrations: [], queries }) {}
		expect(D1Db.atomic).toBeTypeOf("function");
		// @ts-expect-error: D1 has no transactions.
		expect(D1Db.transaction).toBeTypeOf("function"); // still there, for a driver not resolved
	});
});
