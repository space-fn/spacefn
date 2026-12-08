import { Effect, Schema } from "effect";
import type { Statement } from "effect/sql";

import { makeColumn } from "./column.ts";
import { dbFor, pivotKeys } from "./query.ts";
import type { BelongsToMany, ModelLike } from "./relation.ts";

/**
 * Rows a Pivot insert takes at once: two parameters each, under the 100
 * parameters D1 and Durable Object SQLite take in a query.
 */
const INSERT_ROWS = 40;

/** The Pivot, its two columns, and both sides' keys encoded for the database. */
const prepare = (relation: BelongsToMany<any>, parent: object, method: string) =>
	Effect.gen(function* () {
		const owner = parent.constructor as ModelLike;
		const related = relation.related();
		if (typeof owner?.table !== "string" || owner.db !== related.db)
			return yield* Effect.die(
				new Error(
					`belongsToMany(${related.identifier}).${method}: the parent must be a row of a Model in ${related.identifier}'s database`,
				),
			);
		const { sql, run } = yield* dbFor(related);
		const keys = pivotKeys(owner, relation);
		const ownerKey = Schema.encodeSync(
			owner.fields[owner.primaryKey] as Schema.Codec<unknown, unknown>,
		)((parent as Record<string, unknown>)[owner.primaryKey]);
		const relatedSchema = related.fields[related.primaryKey] as Schema.Top;
		const encode = Schema.encodeSync(relatedSchema as Schema.Codec<unknown, unknown>);
		return {
			sql,
			run,
			pivot: relation.pivot,
			...keys,
			ownerKey,
			encode,
			/** Rows of this parent's links, narrowed by `condition`. */
			where: (condition?: Statement.Fragment) =>
				condition
					? sql`${sql(keys.foreign)} = ${ownerKey} AND ${condition}`
					: sql`${sql(keys.foreign)} = ${ownerKey}`,
			relatedIn: (values: readonly unknown[]) =>
				makeColumn(relation.pivot, keys.related, relatedSchema).in(values).render(sql),
		};
	});

export const attach = (relation: BelongsToMany<any>, parent: object, keys: readonly unknown[]) =>
	Effect.gen(function* () {
		const p = yield* prepare(relation, parent, "attach");
		const rows = [...new Set(keys.map((key) => p.encode(key)))].map((key) => ({
			[p.foreign]: p.ownerKey,
			[p.related]: key,
		}));
		for (let i = 0; i < rows.length; i += INSERT_ROWS) {
			const batch = rows.slice(i, i + INSERT_ROWS) as [Record<string, unknown>];
			yield* p.run(
				p.sql`INSERT INTO ${p.sql(p.pivot)} ${p.sql.insert(batch)} ON CONFLICT DO NOTHING`,
			);
		}
	});

export const detach = (relation: BelongsToMany<any>, parent: object, keys?: readonly unknown[]) =>
	Effect.gen(function* () {
		const p = yield* prepare(relation, parent, "detach");
		if (keys?.length === 0) return;
		yield* p.run(p.sql`DELETE FROM ${p.sql(p.pivot)} WHERE ${p.where(keys && p.relatedIn(keys))}`);
	});

export const sync = (relation: BelongsToMany<any>, parent: object, keys: readonly unknown[]) =>
	Effect.gen(function* () {
		yield* attach(relation, parent, keys);
		const p = yield* prepare(relation, parent, "sync");
		yield* p.run(
			p.sql`DELETE FROM ${p.sql(p.pivot)} WHERE ${p.where(p.sql`NOT (${p.relatedIn(keys)})`)}`,
		);
	});
