import { SqliteClient } from "@effect/sql-sqlite-node";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, Layer, Schema, type Scope } from "effect";
import { Reactivity } from "effect/reactivity";
import { SqlClient } from "effect/sql";

import { transactional, type DbConnection } from "../src/db/connection.ts";
import { database } from "../src/db/database.ts";
import * as Model from "../src/db/model/index.ts";
import { CurrentLocale, LangModules, Translation } from "../src/lang/lang.ts";
import { compileScript, Migration } from "../src/sql/schema/index.ts";
import { memoryPostgres } from "../src/testing/platform.ts";

const createProducts = Migration.make((schema) =>
	schema.create("products", (t) => {
		t.id();
		t.translated("name");
		t.integer("price");
	}),
);
const migrationsFor = (dialect: "sqlite" | "postgres") =>
	[
		{ id: "2026_01_01_000000_create_products", sql: compileScript(createProducts.ops, dialect) },
	] as const;

class SqliteDb extends database<SqliteDb, {}>()({
	name: "shop",
	migrations: migrationsFor("sqlite"),
	queries: {},
}) {}
class PgDb extends database<PgDb, {}>()({
	name: "shop",
	migrations: migrationsFor("postgres"),
	queries: {},
} as never) {}

const productOn = (db: typeof SqliteDb | typeof PgDb) =>
	class Product extends Model.Class<Product>("Product")(
		{ id: Model.Id, name: Model.Translated(Schema.String), price: Schema.Number },
		{ table: "products", db },
	) {};

/** Creates, queries in one Locale, and merges per Locale, on either dialect. */
const roundTrip = (db: typeof SqliteDb | typeof PgDb) =>
	Effect.gen(function* () {
		const Product = productOn(db);
		const chair = yield* Product.create({ name: { en: "Chair", fr: "Chaise" }, price: 5 });
		yield* Product.create({ name: { en: "Table" }, price: 9 });
		expect(chair.name).toEqual({ en: "Chair", fr: "Chaise" });

		const french = yield* Product.query().where(Product.columns.name.in("fr").eq("Chaise")).get();
		expect(french.map((p) => p.price)).toEqual([5]);
		const sorted = yield* Product.query().orderBy(Product.columns.name.in("en").desc()).get();
		expect(sorted.map((p) => p.name.en)).toEqual(["Table", "Chair"]);

		// Another edit lands between this read and the update: the merge keeps it.
		yield* (yield* Product.findOrFail(chair.id)).update({ name: { de: "Stuhl" } });
		const merged = yield* chair.update({ name: { fr: null, es: "Silla" }, price: 6 });
		expect(merged.name).toEqual({ en: "Chair", de: "Stuhl", es: "Silla" });
		expect(merged.price).toBe(6);
		const priced = yield* merged.update({ price: 7 });
		expect(priced.name).toEqual(merged.name);
	});

const Sqlite = SqliteClient.layer({ filename: ":memory:" }).pipe(Layer.provide(Reactivity.layer));
const SqliteLayer = SqliteDb.layer(Effect.map(SqlClient.SqlClient, transactional)).pipe(
	Layer.provide(Sqlite),
	Layer.fresh,
);
const pgLayer = (connect: Effect.Effect<DbConnection, unknown, Scope.Scope>) =>
	PgDb.layer(connect).pipe(Layer.fresh);

const lang = (locale: string) =>
	Layer.mergeAll(
		Layer.succeed(LangModules, { locales: ["en", "fr"], defaultLocale: "en", namespaces: {} }),
		Layer.succeed(CurrentLocale, locale),
	);

describe("Translated columns", () => {
	it.effect("store each Locale in one JSON column, queried and merged per Locale", () =>
		roundTrip(SqliteDb).pipe(Effect.provide(SqliteLayer)),
	);

	it.live(
		"do the same on Postgres",
		() => roundTrip(PgDb).pipe(Effect.provide(pgLayer(memoryPostgres()))),
		30_000,
	);

	it.effect("need the default Locale's value", () =>
		Effect.gen(function* () {
			const Product = productOn(SqliteDb);
			const missing = yield* Effect.exit(Product.create({ name: { fr: "Chaise" }, price: 5 }));
			expect(Exit.isFailure(missing)).toBe(true);
			const chair = yield* Product.create({ name: { en: "Chair" }, price: 5 });
			const removed = yield* Effect.exit(chair.update({ name: { en: null } }));
			expect(Exit.isFailure(removed)).toBe(true);
		}).pipe(Effect.provide(SqliteLayer)),
	);

	it.effect("read in the request's Locale, falling back to the default", () =>
		Effect.gen(function* () {
			const name = { en: "Chair", fr: "Chaise" };
			expect(yield* Translation.pick(name).pipe(Effect.provide(lang("fr-CA")))).toBe("Chaise");
			expect(yield* Translation.pick(name).pipe(Effect.provide(lang("de")))).toBe("Chair");
		}),
	);
});
