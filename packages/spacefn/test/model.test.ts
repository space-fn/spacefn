import { SqliteClient } from "@effect/sql-sqlite-node";
import { describe, expect, it } from "@effect/vitest";
import { DateTime, Effect, Exit, Layer, Option, Schema } from "effect";
import { Reactivity } from "effect/reactivity";
import { SqlClient, Statement } from "effect/sql";

import { transactional } from "../src/db/connection.ts";
import { database } from "../src/db/database.ts";
import * as Model from "../src/db/model/index.ts";

// Shaped like a generated `.space/db/shop.ts`.
const migrations = [
	{
		id: "2026_01_01_000000_create_shops",
		sql: `CREATE TABLE shops (id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, open INTEGER NOT NULL DEFAULT 1, created_at TEXT, updated_at TEXT);
CREATE TABLE products (id INTEGER PRIMARY KEY AUTOINCREMENT, shop_id INTEGER NOT NULL REFERENCES shops (id), name TEXT NOT NULL, price INTEGER NOT NULL);`,
	},
] as const;

interface Tables {
	shops: {
		id: "bigInteger";
		slug: "string";
		name: "string";
		open: "boolean";
		created_at: "dateTime?";
		updated_at: "dateTime?";
	};
	products: { id: "bigInteger"; shop_id: "bigInteger"; name: "string"; price: "integer" };
}

class ShopDb extends database<ShopDb, {}>()({ name: "shop", migrations, queries: {} }) {
	declare readonly "~spacefn/tables": Tables;
}

class Shop extends Model.Class<Shop>("Shop")(
	{
		id: Model.Id,
		slug: Schema.String,
		name: Schema.String,
		open: Model.Boolean,
		createdAt: Model.CreatedAt,
		updatedAt: Model.UpdatedAt,
	},
	{ table: "shops", db: ShopDb },
) {
	static products = Model.hasMany(() => Product);
	static cheapest = Model.hasOne(() => Product);
}

class Product extends Model.Class<Product>("Product")(
	{ id: Model.Id, shopId: Schema.Number, name: Schema.String, price: Schema.Number },
	{ table: "products", db: ShopDb },
) {
	static shop = Model.belongsTo(() => Shop);
}

const ShopFactory = Model.factory(Shop, {
	definition: (n) => ({ slug: `shop-${n}`, name: `Shop ${n}`, open: true }),
	states: { closed: { open: false } },
});

const Sqlite = SqliteClient.layer({ filename: ":memory:" }).pipe(Layer.provide(Reactivity.layer));
const connect = Effect.map(SqlClient.SqlClient, transactional);
const Db = ShopDb.layer(connect).pipe(Layer.provide(Sqlite), Layer.fresh);

describe("Model", () => {
	it.effect("creates rows from the insert fields and finds them by column", () =>
		Effect.gen(function* () {
			const shop = yield* Shop.create({ slug: "acme", name: "Acme", open: true });
			expect(shop).toBeInstanceOf(Shop);
			expect(shop.id).toBe(1);
			expect(DateTime.isDateTime(shop.createdAt)).toBe(true);

			const found = yield* Shop.query().where(Shop.slug.eq("acme")).firstOrFail();
			expect(found.name).toBe("Acme");
			expect(found.open).toBe(true);
			// `name` is a static of every class, so its column is only in `columns`.
			const byName = yield* Shop.query().where(Shop.columns.name.eq("Acme")).get();
			expect(byName.map((s) => s.slug)).toEqual(["acme"]);
			expect(Option.isNone(yield* Shop.query().where(Shop.slug.eq("nope")).first())).toBe(true);

			const missing = yield* Effect.exit(Shop.findOrFail(99));
			expect(Exit.isFailure(missing) && JSON.stringify(missing.cause)).toContain("NotFound");
		}).pipe(Effect.provide(Db)),
	);

	it.effect("matches a user's text as written, wildcards included", () =>
		Effect.gen(function* () {
			yield* Shop.create({ slug: "half", name: "50% off_now", open: true });
			yield* Shop.create({ slug: "plain", name: "50 off now", open: true });
			const slugs = (condition: Model.Condition<Shop>) =>
				Effect.map(Shop.query().where(condition).orderBy(Shop.id.asc()).get(), (rows) =>
					rows.map((shop) => shop.slug),
				);
			const name = Shop.columns.name;
			expect(yield* slugs(name.like("50%"))).toEqual(["half", "plain"]);
			expect(yield* slugs(name.contains("%"))).toEqual(["half"]);
			expect(yield* slugs(name.contains("f_n"))).toEqual(["half"]);
			expect(yield* slugs(name.startsWith("50%"))).toEqual(["half"]);
			expect(yield* slugs(name.endsWith("_now"))).toEqual(["half"]);
			expect(Model.escapeLike(String.raw`a\b%_`)).toBe(String.raw`a\\b\%\_`);
		}).pipe(Effect.provide(Db)),
	);

	it.effect("filters, orders, limits and counts", () =>
		Effect.gen(function* () {
			yield* ShopFactory.createMany(3);
			yield* ShopFactory.state("closed").create({ slug: "shut" });
			const open = yield* Shop.query().where(Shop.open.eq(true)).orderBy(Shop.id.desc()).get();
			expect(open.map((s) => s.id)).toEqual([3, 2, 1]);
			expect(yield* Shop.query().where(Shop.open.eq(false)).count()).toBe(1);
			const page = yield* Shop.query()
				.where(Model.or(Shop.slug.eq("shut"), Shop.id.in([1, 2])))
				.orderBy(Shop.id.asc())
				.limit(2)
				.offset(1)
				.get();
			expect(page.map((s) => s.slug)).toEqual(["shop-2", "shut"]);
			expect(yield* Shop.query().where(Shop.id.in([])).count()).toBe(0);
		}).pipe(Effect.provide(Db)),
	);

	it.effect("updates and deletes a row", () =>
		Effect.gen(function* () {
			const shop = yield* ShopFactory.create();
			const renamed = yield* shop.update({ name: "Renamed", open: false });
			expect([renamed.name, renamed.open, renamed.slug]).toEqual(["Renamed", false, shop.slug]);
			expect((yield* Shop.findOrFail(shop.id)).name).toBe("Renamed");
			yield* renamed.delete();
			expect(Option.isNone(yield* Shop.find(shop.id))).toBe(true);
		}).pipe(Effect.provide(Db)),
	);

	it.effect("writes only the changed fields, so a stale instance undoes nothing", () =>
		Effect.gen(function* () {
			const shop = yield* ShopFactory.create();
			const stale = yield* Shop.findOrFail(shop.id);
			yield* shop.update({ name: "Renamed" });
			const closed = yield* stale.update({ open: false });
			expect([closed.name, closed.open]).toEqual(["Renamed", false]);
			// Nothing to change still answers the row as it is now.
			expect((yield* stale.update({})).name).toBe("Renamed");
		}).pipe(Effect.provide(Db)),
	);

	it.effect("fails with NotFound when the row was deleted before the update", () =>
		Effect.gen(function* () {
			const shop = yield* ShopFactory.create();
			const stale = yield* Shop.findOrFail(shop.id);
			yield* shop.delete();
			for (const changes of [{ name: "Late" }, {}]) {
				const error = yield* Effect.flip(stale.update(changes));
				expect(error._tag).toBe("NotFound");
			}
		}).pipe(Effect.provide(Db)),
	);

	it.effect("rolls back every Model call of a transaction that fails", () =>
		Effect.gen(function* () {
			yield* ShopDb.transaction(
				Effect.gen(function* () {
					yield* ShopFactory.create();
					yield* ShopFactory.create();
				}),
			);
			const failed = yield* Effect.exit(
				ShopDb.transaction(
					Effect.gen(function* () {
						yield* ShopFactory.create();
						return yield* Effect.fail("sold out" as const);
					}),
				),
			);
			expect(failed).toEqual(Exit.fail("sold out"));
			expect(yield* Shop.query().count()).toBe(2);
		}).pipe(Effect.provide(Db)),
	);

	it.effect("takes a list longer than D1's 100 parameters, in in() and with()", () =>
		Effect.gen(function* () {
			const shops = yield* ShopFactory.createMany(150);
			yield* Product.create({ shopId: shops[149]!.id, name: "Mug", price: 900 });
			// SQLite here takes 32,766 parameters, so count what each statement binds.
			const bound: number[] = [];
			const counting = Effect.provideService(Statement.CurrentTransformer, (statement) =>
				Effect.sync(() => (bound.push(statement.compile()[1].length), statement)),
			);
			const ids = shops.map((s) => s.id);
			expect(yield* counting(Shop.query().where(Shop.id.in(ids)).count())).toBe(150);
			const slugs = shops.map((s) => s.slug);
			expect(yield* counting(Shop.query().where(Shop.slug.in(slugs)).count())).toBe(150);
			const loaded = yield* counting(Shop.query().where(Shop.id.in(ids)).with(Shop.products).get());
			expect(loaded.flatMap((s) => s.products.map((p) => p.name))).toEqual(["Mug"]);
			expect(bound.length).toBeGreaterThanOrEqual(4);
			expect(Math.max(...bound)).toBeLessThanOrEqual(100);
		}).pipe(Effect.provide(Db)),
	);

	it.effect("eager-loads relations with one query each", () =>
		Effect.gen(function* () {
			const [a, b] = yield* ShopFactory.createMany(2);
			yield* Product.create({ shopId: a!.id, name: "Mug", price: 900 });
			yield* Product.create({ shopId: a!.id, name: "Cap", price: 500 });

			const shops = yield* Shop.query()
				.with(Shop.products, Shop.cheapest)
				.orderBy(Shop.id.asc())
				.get();
			expect(shops.map((s) => s.products.map((p) => p.name))).toEqual([["Mug", "Cap"], []]);
			expect(shops.map((s) => Option.isSome(s.cheapest))).toEqual([true, false]);
			expect(shops[1]!.id).toBe(b!.id);

			const products = yield* Product.query().with(Product.shop).get();
			expect(products.map((p) => Option.getOrThrow(p.shop).slug)).toEqual([a!.slug, a!.slug]);
		}).pipe(Effect.provide(Db)),
	);

	it("is a type error when a Model drifts from its migrations", () => {
		const check = () => {
			Model.Class<{}>("Gone")(
				{ id: Model.Id, nope: Schema.String },
				// @ts-expect-error nope has no column in shops
				{ table: "shops", db: ShopDb },
			);
			Model.Class<{}>("Gone")(
				{ id: Model.Id },
				// @ts-expect-error no migration creates table gone
				{ table: "gone", db: ShopDb },
			);
		};
		expect(check).toBeTypeOf("function");
	});

	it("builds rows for tests and seeds without saving them", () => {
		const one = ShopFactory.make();
		const closed = ShopFactory.state("closed").make({ name: "Shut" });
		expect(one.slug).toMatch(/^shop-\d+$/);
		expect(closed).toMatchObject({ open: false, name: "Shut" });
	});
});
