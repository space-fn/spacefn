import { expect } from "@effect/vitest";
import { Cause, Effect, Exit, Layer, Option, Schema, type Scope } from "effect";

import { unsafe, type DbConnection } from "../src/db/connection.ts";
import { database } from "../src/db/database.ts";
import * as Model from "../src/db/model/index.ts";
import * as Statement from "../src/db/statement.ts";

// A shop whose order takes its stock, run by the atomic tests on every driver.

// The guard is a CHECK: stock never goes below zero. A name is unique, for upserts.
// Made per driver, as an id column differs: no migrations on the class.
const tables = (id: string) => [
	`CREATE TABLE products (id ${id}, name TEXT NOT NULL UNIQUE, stock INTEGER NOT NULL CHECK (stock >= 0), deleted_at TEXT)`,
	`CREATE TABLE orders (id ${id}, product_id INTEGER NOT NULL, quantity INTEGER NOT NULL)`,
];

export const queries = {
	takeStock: {
		mode: "exec",
		columns: {},
		parts: [
			{
				sql: "UPDATE products SET stock = stock - ? WHERE id = ?",
				params: ["quantity", "productId"],
				gate: null,
			},
		],
	},
	findProduct: {
		mode: "one",
		columns: { name: "string", stock: "number" },
		parts: [{ sql: "SELECT name, stock FROM products WHERE id = ?", params: ["id"], gate: null }],
	},
	// queries/orders/count.sql
	"orders.count": {
		mode: "one",
		columns: { n: "number" },
		parts: [{ sql: "SELECT count(*) AS n FROM orders", params: [], gate: null }],
	},
} as const;

export interface Queries {
	takeStock: {
		params: { readonly quantity: number; readonly productId: number };
		row: never;
		mode: "exec";
	};
	findProduct: {
		params: { readonly id: number };
		row: { readonly name: string; readonly stock: number };
		mode: "one";
	};
	"orders.count": { params: Record<string, never>; row: { readonly n: number }; mode: "one" };
}

export class ShopDb extends database<ShopDb, Queries>()({
	name: "shop",
	migrations: [],
	queries,
}) {}

export class Product extends Model.Class<Product>("Product")(
	{ id: Model.Id, name: Schema.String, stock: Schema.Number, deletedAt: Model.DeletedAt },
	{ table: "products", db: ShopDb, softDeletes: true },
) {}

class Order extends Model.Class<Order>("Order")(
	{ id: Model.Id, productId: Schema.Number, quantity: Schema.Number },
	{ table: "orders", db: ShopDb },
) {}

export class OtherDb extends database<OtherDb, Pick<Queries, "takeStock">>()({
	name: "other",
	migrations: [],
	queries: { takeStock: queries.takeStock },
}) {}

/** One order taking its stock, on any driver: both rows or neither. */
const scenario = Effect.gen(function* () {
	const [lamp] = yield* ShopDb.atomic([Statement.insert(Product, { name: "Lamp", stock: 3 })]);
	expect(lamp).toMatchObject({ id: 1, name: "Lamp", stock: 3 });

	const [order, taken, product, none] = yield* ShopDb.atomic([
		Statement.insert(Order, { productId: lamp.id, quantity: 2 }),
		ShopDb.takeStock.statement({ quantity: 2, productId: lamp.id }),
		ShopDb.findProduct.statement({ id: lamp.id }),
		ShopDb.takeStock.statement({ quantity: 1, productId: 99 }),
	]);
	expect(order).toBeInstanceOf(Order);
	expect(order).toMatchObject({ id: 1, productId: 1, quantity: 2 });
	expect(taken).toBe(1);
	expect(product).toEqual(Option.some({ name: "Lamp", stock: 1 }));
	expect(none).toBe(0);

	// Two more would take stock below zero: the CHECK fails, the order goes too.
	const failed = yield* Effect.exit(
		ShopDb.atomic([
			Statement.insert(Order, { productId: lamp.id, quantity: 2 }),
			ShopDb.takeStock.statement({ quantity: 2, productId: lamp.id }),
		]),
	);
	expect(Exit.isFailure(failed) && Cause.squash(failed.cause)).toMatchObject({
		_tag: "SqlError",
		reason: { _tag: "ConstraintError" },
	});
	expect(yield* ShopDb.orders.count()).toEqual(Option.some({ n: 1 }));
	expect(yield* ShopDb.findProduct({ id: lamp.id })).toEqual(
		Option.some({ name: "Lamp", stock: 1 }),
	);

	// Upserts and bulk updates go in one atomic write too.
	const byName = { on: [Product.columns.name] } as const;
	const [desk, restocked, low] = yield* ShopDb.atomic([
		Statement.upsert(Product, { name: "Desk", stock: 1 }, byName),
		Statement.upsert(Product, { name: "Lamp", stock: 5 }, byName),
		Statement.update(Product.query().where(Product.stock.lt(2)), { stock: 4 }),
	]);
	expect(desk).toBeInstanceOf(Product);
	expect(desk).toMatchObject({ id: 2, name: "Desk", stock: 1 });
	expect(restocked).toMatchObject({ id: 1, name: "Lamp", stock: 5 });
	expect(low).toBe(1);
	expect(yield* Product.query().pluck(Product.stock)).toEqual([5, 4]);

	// A bulk update rolls back with the rest.
	const overSold = yield* Effect.exit(
		ShopDb.atomic([
			Statement.update(Product.query(), { stock: 9 }),
			ShopDb.takeStock.statement({ quantity: 10, productId: lamp.id }),
		]),
	);
	expect(Exit.isFailure(overSold)).toBe(true);
	expect(yield* Product.query().pluck(Product.stock)).toEqual([5, 4]);

	// A delete of a soft-deleting Model trashes rows, once.
	const desks = () => Product.query().where(Product.columns.name.eq("Desk"));
	const [trashed, again] = yield* ShopDb.atomic([
		Statement.delete(desks()),
		Statement.delete(desks()),
	]);
	expect([trashed, again]).toEqual([1, 0]);
	expect(yield* Product.query().count()).toBe(1);
	expect(yield* Product.query().withTrashed().count()).toBe(2);
});

export const run = <R>(
	connect: Effect.Effect<DbConnection, unknown, Scope.Scope | R>,
	id: string,
) =>
	scenario.pipe(
		Effect.provide(
			ShopDb.layer(
				Effect.tap(connect, (db) => Effect.forEach(tables(id), (sql) => unsafe(db, { sql }))),
			).pipe(Layer.fresh),
		),
	);
