import { Effect, Schema, type Context } from "effect";

import { defaultLocale } from "../lang/lang.ts";
import { makeStatement, type Prepared, type Statement } from "./atomic.ts";
import { snake } from "./model/column.ts";
import type { DbService } from "./model/model.ts";
import { decodeRows } from "./model/query.ts";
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
