import { Effect, Schema, type Context } from "effect";
import type { Statement as Sql } from "effect/sql";

import { defaultLocale } from "../lang/lang.ts";
import { makeStatement, type Prepared, type Statement } from "./atomic.ts";
import type { AtomicResult } from "./connection.ts";
import { snake } from "./model/column.ts";
import type { DbService, UpsertOptions } from "./model/model.ts";
import { decodeRows, writesOf, type ChangesOf, type Query } from "./model/query.ts";
import type { ModelLike } from "./model/relation.ts";

export type { Statement, StatementResult } from "./atomic.ts";

/** A name in double quotes, as SQLite and Postgres both read it. */
const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;

type InsertableModel = ModelLike & {
	readonly db: Context.Key<any, any>;
	readonly insert: Schema.Top;
	readonly columns: Readonly<Record<string, object>>;
	readonly create: (input: any) => unknown;
};

/**
 * `INSERT … RETURNING *` for one row of `model`, as `Model.create` writes it:
 * the fields that set themselves are set. It gives the row as stored.
 *
 * ```ts
 * const [order] = yield* ShopDb.atomic([
 * 	Statement.insert(Order, { productId, quantity }),
 * 	ShopDb.takeStock.statement({ productId, quantity }),
 * ]);
 * ```
 */
export const insert = <C extends InsertableModel>(
	model: C,
	input: Parameters<C["create"]>[0],
): Statement<InstanceType<C>, DbService<C["db"]>> =>
	makeStatement((model.db as { key: string }).key, () =>
		Effect.gen(function* () {
			const fail = (cause: unknown) =>
				Effect.die(
					new Error(`Statement.insert(${model.identifier}): the values don't fit the Model`, {
						cause,
					}),
				);
			const made = (yield* model.insert
				.makeEffect(input as never)
				.pipe(Effect.catch(fail))) as Record<string, unknown>;
			const locale = yield* defaultLocale;
			// A Translated column has no `eq`: it is compared per Locale.
			for (const [field, column] of Object.entries(model.columns))
				if (
					!("eq" in column) &&
					field in made &&
					(made[field] as Record<string, unknown>)[locale] == null
				)
					return yield* Effect.die(
						new Error(`Statement.insert(${model.identifier}): ${field} needs its ${locale} value`),
					);
			const row = yield* Schema.encodeEffect(
				model.insert as Schema.Codec<unknown, Record<string, unknown>>,
			)(made).pipe(Effect.catch(fail));
			const names = Object.keys(row);
			const table = quoted(model.table);
			// A row of only generated columns has nothing to list.
			const sql = names.length
				? `INSERT INTO ${table} (${names.map((n) => quoted(snake(n))).join(", ")}) VALUES (${names.map(() => "?").join(", ")}) RETURNING *`
				: `INSERT INTO ${table} DEFAULT VALUES RETURNING *`;
			return {
				statement: { sql, params: Object.values(row) },
				read: (result) =>
					Effect.map(
						decodeRows(model, result as readonly Record<string, unknown>[]),
						(rows) => rows[0] as InstanceType<C>,
					),
			} satisfies Prepared<InstanceType<C>>;
		}),
	);

/** The key of the database class Model `model` lives in. */
const dbKey = (model: ModelLike) => (model.db as { key: string }).key;

/** `build`'s SQL on the connection's dialect, with `?` or `$n` parameters. */
const compiled = (
	sql: Sql.Constructor,
	build: (sql: Sql.Constructor) => Effect.Effect<Sql.Fragment>,
) => Effect.map(build(sql), (fragment) => (fragment as Sql.Statement<unknown>).compile());

/** A bulk write as a statement: it gives how many rows it changed. */
const counted = <Db>(
	model: ModelLike,
	build: (sql: Sql.Constructor) => Effect.Effect<Sql.Fragment>,
): Statement<number, Db> =>
	makeStatement(dbKey(model), (connection) =>
		Effect.map(compiled(connection.sql, build), ([sql, params]) => ({
			statement: { sql, params },
			read: (result) => Effect.succeed(typeof result === "number" ? result : result.length),
		})),
	);

/**
 * `query().update(changes)` as a statement: it sets `changes` on every row the
 * query matches, and the fields that set themselves, such as `updatedAt`. It gives
 * how many rows changed. An order, limit or offset on the query is a defect.
 *
 * ```ts
 * const [, moved] = yield* ShopDb.atomic([
 * 	Statement.insert(Shelf, { name: "Sale" }),
 * 	Statement.update(Product.query().where(Product.onSale.eq(true)), { shelf: "Sale" }),
 * ]);
 * ```
 */
export const update = <C extends ModelLike>(
	query: Query<C, any, any>,
	changes: ChangesOf<C>,
): Statement<number, DbService<C["db"]>> => {
	const writes = writesOf(query);
	return counted(writes.ctor, writes.update(changes as Record<string, unknown>));
};

/**
 * `query().delete()` as a statement: it deletes every row the query matches, or on a
 * soft-deleting Model sets `deletedAt` on those not Trashed already. It gives how many.
 * An order, limit or offset on the query is a defect.
 */
const delete_ = <C extends ModelLike>(
	query: Query<C, any, any>,
): Statement<number, DbService<C["db"]>> => {
	const writes = writesOf(query);
	return counted(writes.ctor, writes.delete);
};
export { delete_ as delete };

type UpsertableModel = InsertableModel & {
	readonly upsert: (input: any, options: UpsertOptions<any>) => unknown;
};

/**
 * `Model.upsert(input, { on })` as a statement: it inserts the row, or updates the
 * one whose `on` columns clash, and gives the row as stored. The `on` columns need
 * a unique index.
 *
 * ```ts
 * const [product] = yield* ShopDb.atomic([
 * 	Statement.upsert(Product, { sku, name, price }, { on: [Product.sku] }),
 * ]);
 * ```
 */
export const upsert = <C extends UpsertableModel>(
	model: C,
	input: Parameters<C["upsert"]>[0],
	options: UpsertOptions<InstanceType<C>>,
): Statement<InstanceType<C>, DbService<C["db"]>> =>
	makeStatement(dbKey(model), (connection) =>
		Effect.map(
			compiled(connection.sql, (sql) =>
				(
					model as unknown as {
						"~spacefn/upsert": (
							sql: Sql.Constructor,
							input: unknown,
							options: UpsertOptions<unknown>,
						) => Effect.Effect<Sql.Fragment>;
					}
				)["~spacefn/upsert"](sql, input, options as UpsertOptions<unknown>),
			),
			([sql, params]) => ({
				statement: { sql, params },
				read: (result: AtomicResult) =>
					Effect.map(
						decodeRows(model, result as readonly Record<string, unknown>[]),
						(rows) => rows[0] as InstanceType<C>,
					),
			}),
		),
	);
