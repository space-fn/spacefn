import { Effect, Option, Schema, Stream } from "effect";
import type { SqlError, Statement } from "effect/sql";

import { NotFound } from "../../errors.ts";
import { counted, withStatement, type Statement as AtomicStatement } from "../atomic.ts";
import { guarded } from "../connection.ts";
import { connectionOf } from "../database.ts";
import {
	camel,
	columnParts,
	makeColumn,
	snake,
	type Column,
	type Condition,
	type Order,
} from "./column.ts";
import { trashedNow, type DbService } from "./model.ts";
import type { BelongsToMany, Loaded, ModelLike, Relation, RelationOf } from "./relation.ts";

/** The static that holds relation `R` on Model class `C`: `"products"` for `Shop.products`. */
export type RelationKey<C, R> = { [K in keyof C]: C[K] extends R ? K : never }[keyof C] & string;

/** What `.with(...relations)` adds to each row. */
export type WithLoaded<C, R> = { readonly [K in RelationKey<C, R>]: Loaded<C[K]> };

/**
 * A Scope: a reusable part of a query, kept as a static on the Model and applied
 * with `.pipe`. A Scope that takes arguments is a function that returns one.
 *
 * ```ts
 * static published: Model.Scope<typeof Post> = (q) => q.where(Post.publishedAt.isNotNull());
 * static byAuthor = (id: number): Model.Scope<typeof Post> => (q) => q.where(Post.authorId.eq(id));
 * ```
 */
export type Scope<C extends ModelLike> = (query: Query<C>) => Query<C>;

/** A page of rows from `paginate`, with what a pager needs. */
export interface Paginated<A> {
	readonly rows: readonly A[];
	/** The rows on every page. */
	readonly total: number;
	/** This page, from 1. */
	readonly page: number;
	readonly perPage: number;
	/** How many pages there are: 0 when there are no rows. */
	readonly pages: number;
}

/** What only a query of a soft-deleting Model has: `never` on any other. */
type IfSoft<C, A> = C extends { readonly softDeletes: true } ? A : never;

/** The changes a bulk `update` takes: any of the Model's update fields. */
export type ChangesOf<C> = C extends { readonly update: { readonly Type: infer U } }
	? Partial<U>
	: never;

/**
 * A query over one Model's table, built from its static `query()`. Nothing runs until
 * `first`, `firstOrFail`, `get`, `count` or `paginate`, which need the Model's database service.
 */
export interface Query<C extends ModelLike, M = InstanceType<C>, R = DbService<C["db"]>> {
	/** Rows where every condition holds; call it again to add more. */
	readonly where: (...conditions: readonly Condition<InstanceType<C>>[]) => Query<C, M, R>;
	readonly orderBy: (...orders: readonly Order<InstanceType<C>>[]) => Query<C, M, R>;
	readonly limit: (count: number) => Query<C, M, R>;
	readonly offset: (count: number) => Query<C, M, R>;
	/** Applies Scopes in order: `Post.query().pipe(Post.published, Post.byAuthor(id))`. */
	readonly pipe: (...scopes: readonly Scope<C>[]) => Query<C, M, R>;
	/** Eager-loads relations onto each row with one more query each. There is no lazy loading. */
	readonly with: <const Rs extends readonly RelationOf<C>[]>(
		...relations: Rs
	) => Query<C, M & WithLoaded<C, Rs[number]>, R>;
	readonly first: () => Effect.Effect<Option.Option<M>, SqlError.SqlError, R>;
	/** The first row, or `NotFound`. */
	readonly firstOrFail: () => Effect.Effect<M, NotFound | SqlError.SqlError, R>;
	readonly get: () => Effect.Effect<readonly M[], SqlError.SqlError, R>;
	readonly count: () => Effect.Effect<number, SqlError.SqlError, R>;
	/**
	 * The sum of a number column over every row the query matches, 0 when there are none.
	 * Like `count`, the aggregates leave out the order, limit and offset.
	 */
	readonly sum: <A extends number | null>(
		column: Column<InstanceType<C>, A>,
	) => Effect.Effect<number, SqlError.SqlError, R>;
	/** The average of a number column, or none when no row has a value. */
	readonly avg: <A extends number | null>(
		column: Column<InstanceType<C>, A>,
	) => Effect.Effect<Option.Option<number>, SqlError.SqlError, R>;
	/** The least value of a column, or none when no row has a value. */
	readonly min: <A>(
		column: Column<InstanceType<C>, A>,
	) => Effect.Effect<Option.Option<Exclude<A, null>>, SqlError.SqlError, R>;
	/** The greatest value of a column, or none when no row has a value. */
	readonly max: <A>(
		column: Column<InstanceType<C>, A>,
	) => Effect.Effect<Option.Option<Exclude<A, null>>, SqlError.SqlError, R>;
	/** Whether any row matches. */
	readonly exists: () => Effect.Effect<boolean, SqlError.SqlError, R>;
	/** One column of each row, in the query's order, limit and offset. */
	readonly pluck: <A>(
		column: Column<InstanceType<C>, A>,
	) => Effect.Effect<readonly A[], SqlError.SqlError, R>;
	/**
	 * Sets `changes` on every row the query matches, in one statement, and gives how
	 * many rows changed. The fields that set themselves, such as `updatedAt`, are set
	 * too. An order, limit or offset on the query is a defect. It is a statement too,
	 * so `atomic([...])` takes it.
	 */
	readonly update: (
		changes: ChangesOf<C>,
	) => Effect.Effect<number, SqlError.SqlError, R> & AtomicStatement<number, DbService<C["db"]>>;
	/**
	 * Deletes every row the query matches, in one statement, and gives how many.
	 * On a soft-deleting Model it sets `deletedAt` on those not Trashed already.
	 * An order, limit or offset on the query is a defect. It is a statement too,
	 * so `atomic([...])` takes it.
	 */
	readonly delete: () => Effect.Effect<number, SqlError.SqlError, R> &
		AtomicStatement<number, DbService<C["db"]>>;
	/** Trashed rows as well as the others. Only on a soft-deleting Model. */
	readonly withTrashed: IfSoft<C, () => Query<C, M, R>>;
	/** Only Trashed rows. Only on a soft-deleting Model. */
	readonly onlyTrashed: IfSoft<C, () => Query<C, M, R>>;
	/** Clears `deletedAt` on every row the query matches and gives how many: use it after `onlyTrashed`. */
	readonly restore: IfSoft<C, () => Effect.Effect<number, SqlError.SqlError, R>>;
	/** Removes every row the query matches for good, and gives how many. */
	readonly forceDelete: IfSoft<C, () => Effect.Effect<number, SqlError.SqlError, R>>;
	/**
	 * Every row the query matches, `size` at a time, ordered by primary key: each
	 * batch is one query, which starts after the last key of the one before. Loaded
	 * relations come with each batch. An order, limit or offset on the query is a defect.
	 */
	readonly chunk: (size: number) => Stream.Stream<readonly M[], SqlError.SqlError, R>;
	/**
	 * One page of rows, by offset, and the count of them all: two queries. It sets
	 * the limit and offset itself. Keep an `orderBy`, or pages may overlap.
	 */
	readonly paginate: (options: {
		readonly page: number;
		readonly perPage: number;
	}) => Effect.Effect<Paginated<M>, SqlError.SqlError, R>;
}

/** The key of the database class Model `ctor` lives in. */
const dbKeyOf = (ctor: ModelLike) => (ctor.db as { key: string }).key;

interface State {
	readonly wheres: readonly Condition<unknown>[];
	readonly orders: readonly Order<unknown>[];
	readonly limit?: number;
	readonly offset?: number;
	readonly withs: readonly Relation[];
	/** Which rows of a soft-deleting Model: by default, those not Trashed. */
	readonly trashed?: "with" | "only" | undefined;
}

type Row = Record<string, unknown>;

/** The connection's `sql` for Model `ctor`, through its database service. */
export const sqlFor = (ctor: ModelLike) => Effect.map(dbFor(ctor), (db) => db.sql);

/**
 * The connection of Model `ctor`, through its database service: its `sql`, and
 * `run` for each statement sent on it.
 */
export const dbFor = (ctor: ModelLike) =>
	Effect.map(ctor.db as Effect.Effect<object>, (db) => {
		const connection = connectionOf(db);
		return {
			sql: connection.sql,
			run: <A, R>(statement: Effect.Effect<A, SqlError.SqlError, R>) =>
				guarded(connection, statement),
		};
	});

/** Decodes database rows (snake_case columns) into instances of `ctor`. */
export const decodeRows = (ctor: ModelLike, rows: readonly Row[]) => {
	const fieldOf = new Map(Object.keys(ctor.fields).map((field) => [snake(field), field]));
	const decode = Schema.decodeUnknownEffect(ctor as unknown as Schema.Top);
	return Effect.forEach(rows, (row) => {
		const input: Row = {};
		for (const [column, value] of Object.entries(row)) input[fieldOf.get(column) ?? column] = value;
		return decode(input).pipe(
			Effect.mapError(
				(cause) =>
					new Error(
						`A ${ctor.identifier} row in ${ctor.table} doesn't match the Model. Check the migrations ran, and the Model matches them.`,
						{ cause },
					),
			),
			Effect.orDie,
		);
	}) as Effect.Effect<Row[]>;
};

const noRows = (sql: Statement.Constructor) => sql.literal("");

/** The soft-delete filter on `ctor`'s rows, the only Default scope: none on other Models. */
const trashedFilter = (ctor: ModelLike, trashed?: "with" | "only"): Condition<unknown>[] => {
	if (!ctor.softDeletes || trashed === "with") return [];
	const deletedAt = makeColumn(ctor.table, "deletedAt", ctor.fields.deletedAt as Schema.Top);
	return [trashed === "only" ? deletedAt.isNotNull() : deletedAt.isNull()];
};

const render = (sql: Statement.Constructor, ctor: ModelLike, state: State) => {
	const wheres = [...state.wheres, ...trashedFilter(ctor, state.trashed)];
	const where = wheres.length
		? sql` WHERE ${sql.and(wheres.map((c) => c.render(sql)))}`
		: noRows(sql);
	const order = state.orders.length
		? sql` ORDER BY ${sql.csv(state.orders.map((o) => o.render(sql)))}`
		: noRows(sql);
	// An offset needs a limit, and "no limit" is spelled differently by each dialect.
	const unlimited = () =>
		sql.literal(
			sql.onDialectOrElse({
				sqlite: () => "-1",
				pg: () => "ALL",
				orElse: () => "18446744073709551615",
			}),
		);
	const limit =
		state.limit !== undefined
			? sql` LIMIT ${state.limit}`
			: state.offset !== undefined
				? sql` LIMIT ${unlimited()}`
				: noRows(sql);
	const offset = state.offset !== undefined ? sql` OFFSET ${state.offset}` : noRows(sql);
	return { where, rest: sql`${order}${limit}${offset}` };
};

/** The static on `ctor` (or a parent class) that holds `relation`, read without running getters. */
const relationKey = (ctor: ModelLike, relation: Relation): string => {
	for (let c: object | null = ctor; c && c !== Function.prototype; c = Object.getPrototypeOf(c))
		for (const key of Object.getOwnPropertyNames(c))
			if (Object.getOwnPropertyDescriptor(c, key)?.value === relation) return key;
	throw new Error(`${ctor.identifier}.with: that relation isn't a static of ${ctor.identifier}`);
};

const rowsWhere = (ctor: ModelLike, field: string, values: readonly unknown[]) =>
	values.length === 0
		? Effect.succeed([] as Row[])
		: run(ctor, {
				wheres: [makeColumn(ctor.table, field, ctor.fields[field] as Schema.Top).in(values)],
				orders: [],
				withs: [],
			});

/** The Pivot's two columns: the one holding `owner`'s key, and the one holding the related row's. */
export const pivotKeys = (owner: ModelLike, relation: BelongsToMany<ModelLike>) => ({
	foreign: snake(relation.foreignKey ?? `${camel(owner.identifier)}Id`),
	related: snake(relation.relatedKey ?? `${camel(relation.related().identifier)}Id`),
});

/** The column a Pivot query gives each related row's owner key in. */
const PIVOT_KEY = "~pivot";

/** The rows of `related` linked to `keys` of `owner`, in one join query, each with its owner's key. */
const pivotRows = (
	owner: ModelLike,
	relation: BelongsToMany<ModelLike>,
	keys: readonly unknown[],
) =>
	Effect.gen(function* () {
		const related = relation.related();
		const { sql, run } = yield* dbFor(related);
		const { foreign, related: relatedKey } = pivotKeys(owner, relation);
		const pivot = relation.pivot;
		const ownerSchema = owner.fields[owner.primaryKey] as Schema.Top;
		const within = sql.and(
			[makeColumn(pivot, foreign, ownerSchema).in(keys), ...trashedFilter(related)].map((c) =>
				c.render(sql),
			),
		);
		const relatedId = `${related.table}.${snake(related.primaryKey)}`;
		const raw = yield* run(
			sql<Row>`SELECT ${sql(related.table)}.*, ${sql(`${pivot}.${foreign}`)} AS ${sql(PIVOT_KEY)} FROM ${sql(related.table)} INNER JOIN ${sql(pivot)} ON ${sql(`${pivot}.${relatedKey}`)} = ${sql(relatedId)} WHERE ${within} ORDER BY ${sql(relatedId)}`,
		);
		const decodeKey = Schema.decodeUnknownSync(ownerSchema as Schema.Codec<unknown, unknown>);
		const owners = raw.map((row) => decodeKey(row[PIVOT_KEY]));
		const rows = yield* decodeRows(
			related,
			raw.map((row) => {
				const copy = { ...row };
				delete copy[PIVOT_KEY];
				return copy;
			}),
		);
		return rows.map((row, i) => [owners[i], row] as const);
	});

const load = (ctor: ModelLike, rows: readonly Row[], relation: Relation) =>
	Effect.gen(function* () {
		const key = relationKey(ctor, relation);
		const related = relation.related();
		if (related.db !== ctor.db)
			return yield* Effect.die(
				new Error(`${ctor.identifier}.${key}: a relationship can't cross databases`),
			);
		if (relation.kind === "belongsToMany") {
			const keys = [...new Set(rows.map((r) => r[ctor.primaryKey]).filter((k) => k != null))];
			const groups = new Map<unknown, Row[]>();
			if (keys.length)
				for (const [owner, child] of yield* pivotRows(ctor, relation, keys)) {
					const group = groups.get(owner);
					if (group) group.push(child);
					else groups.set(owner, [child]);
				}
			for (const row of rows) row[key] = groups.get(row[ctor.primaryKey]) ?? [];
			return;
		}
		if (relation.kind === "belongsTo") {
			const foreignKey = relation.foreignKey ?? `${camel(related.identifier)}Id`;
			const ownerKey = relation.ownerKey ?? related.primaryKey;
			const keys = [...new Set(rows.map((r) => r[foreignKey]).filter((k) => k != null))];
			const owners = new Map(
				(yield* rowsWhere(related, ownerKey, keys)).map((o) => [o[ownerKey], o]),
			);
			for (const row of rows) row[key] = Option.fromNullishOr(owners.get(row[foreignKey]));
			return;
		}
		const foreignKey = relation.foreignKey ?? `${camel(ctor.identifier)}Id`;
		const localKey = relation.localKey ?? ctor.primaryKey;
		const keys = [...new Set(rows.map((r) => r[localKey]).filter((k) => k != null))];
		const groups = new Map<unknown, Row[]>();
		for (const child of yield* rowsWhere(related, foreignKey, keys)) {
			const group = groups.get(child[foreignKey]);
			if (group) group.push(child);
			else groups.set(child[foreignKey], [child]);
		}
		for (const row of rows) {
			const group = groups.get(row[localKey]) ?? [];
			row[key] = relation.kind === "hasMany" ? group : Option.fromNullishOr(group[0]);
		}
	});

const run = (ctor: ModelLike, state: State): Effect.Effect<Row[], SqlError.SqlError> =>
	Effect.gen(function* () {
		const { sql, run } = yield* dbFor(ctor);
		const { where, rest } = render(sql, ctor, state);
		const rows = yield* decodeRows(
			ctor,
			yield* run(sql<Row>`SELECT * FROM ${sql(ctor.table)}${where}${rest}`),
		);
		for (const relation of state.withs) yield* load(ctor, rows, relation);
		return rows;
	});

/** The `SET` of a bulk update, from the Model: see `model.ts`. */
type Sets = (
	sql: Statement.Constructor,
	changes: Record<string, unknown>,
) => Effect.Effect<Statement.Fragment[]>;

/** Each query's state, so `pipe` can read what a Scope built. */
const states = new WeakMap<object, State>();

/** A query's bulk writes as SQL, so `Statement.update` and `Statement.delete` can send them in `atomic`. */
export interface QueryWrites {
	readonly ctor: ModelLike;
	/** `UPDATE … RETURNING` the key of each row changed. */
	readonly update: (
		changes: Record<string, unknown>,
	) => (sql: Statement.Constructor) => Effect.Effect<Statement.Fragment>;
	/** `DELETE`, or a soft delete, `RETURNING` the key of each row changed. */
	readonly delete: (sql: Statement.Constructor) => Effect.Effect<Statement.Fragment>;
}

const writes = new WeakMap<object, QueryWrites>();

/** The bulk writes of `query`, made by `makeQuery`. */
export const writesOf = (query: object): QueryWrites => {
	const found = writes.get(query);
	if (!found) throw new Error("Statement: that isn't a Model's query()");
	return found;
};

export const makeQuery = <C extends ModelLike, M, R>(
	ctor: C,
	state: State = { wheres: [], orders: [], withs: [] },
): Query<C, M, R> => {
	const next = (change: Partial<State>) => makeQuery<C, M, R>(ctor, { ...state, ...change });
	const count = () =>
		Effect.gen(function* () {
			const { sql, run } = yield* dbFor(ctor);
			const { where } = render(sql, ctor, state);
			const [row] = yield* run(
				sql<{ n: number }>`SELECT COUNT(*) AS n FROM ${sql(ctor.table)}${where}`,
			);
			return Number(row?.n ?? 0);
		}) as Effect.Effect<number, SqlError.SqlError, R>;
	const get = () => run(ctor, state) as Effect.Effect<any, SqlError.SqlError, R>;
	const first = () =>
		Effect.map(run(ctor, { ...state, limit: 1 }), (rows) =>
			Option.fromNullishOr(rows[0]),
		) as Effect.Effect<Option.Option<M>, SqlError.SqlError, R>;
	const scalar = (select: (sql: Statement.Constructor) => Statement.Fragment) =>
		Effect.gen(function* () {
			const { sql, run } = yield* dbFor(ctor);
			const { where } = render(sql, ctor, state);
			const [row] = yield* run(
				sql<{ v: unknown }>`SELECT ${select(sql)} AS v FROM ${sql(ctor.table)}${where}`,
			);
			return row?.v ?? null;
		});
	const number = (fn: string) => (column: Column<any, any>) =>
		Effect.map(
			scalar((sql) => sql`${sql.literal(fn)}(${columnParts(column).ref(sql)})`),
			(v) => (v === null ? Option.none() : Option.some(Number(v))),
		);
	const extreme = (fn: string) => (column: Column<any, any>) => {
		const { ref, schema } = columnParts(column);
		const decode = Schema.decodeUnknownSync(schema as Schema.Codec<unknown, unknown>);
		return Effect.map(
			scalar((sql) => sql`${sql.literal(fn)}(${ref(sql)})`),
			(v) => (v === null ? Option.none() : Option.some(decode(v))),
		) as Effect.Effect<any, SqlError.SqlError, R>;
	};
	/** Dies when the query has what a one-statement write or `chunk` can't honour. */
	const plain = (what: string) =>
		state.orders.length || state.limit !== undefined || state.offset !== undefined
			? Effect.die(
					new Error(
						`${ctor.identifier}.query().${what}: an order, limit or offset can't apply here`,
					),
				)
			: Effect.void;
	const key = makeColumn(ctor.table, ctor.primaryKey, ctor.fields[ctor.primaryKey] as Schema.Top);
	/** A one-statement write over the rows `target` matches, returning their keys. */
	const writeSql =
		(
			what: string,
			statement: (
				sql: Statement.Constructor,
				where: Statement.Fragment,
			) => Effect.Effect<Statement.Fragment>,
			target: State = state,
		) =>
		(sql: Statement.Constructor) =>
			Effect.gen(function* () {
				yield* plain(what);
				const { where } = render(sql, ctor, target);
				return sql`${yield* statement(sql, where)} RETURNING ${sql(snake(ctor.primaryKey))}`;
			});
	/** Runs a write from `writeSql` and gives how many rows it changed. */
	const write = (build: (sql: Statement.Constructor) => Effect.Effect<Statement.Fragment>) =>
		Effect.gen(function* () {
			const { sql, run } = yield* dbFor(ctor);
			const rows = yield* run(sql`${yield* build(sql)}`);
			return rows.length;
		}) as Effect.Effect<number, SqlError.SqlError, R>;
	const updateSql = (changes: Record<string, unknown>) =>
		writeSql("update", (sql, where) =>
			Effect.map(
				(ctor as unknown as { "~spacefn/sets": Sets })["~spacefn/sets"](sql, changes),
				(sets) => sql`UPDATE ${sql(ctor.table)} SET ${sql.csv(sets)}${where}`,
			),
		);
	const forceDeleteSql = writeSql("delete", (sql, where) =>
		Effect.succeed(sql`DELETE FROM ${sql(ctor.table)}${where}`),
	);
	const deleteSql = ctor.softDeletes
		? // A row Trashed already keeps the time it was deleted.
			writeSql(
				"delete",
				(sql, where) =>
					Effect.map(trashedNow(sql), (set) => sql`UPDATE ${sql(ctor.table)} SET ${set}${where}`),
				{ ...state, trashed: undefined },
			)
		: forceDeleteSql;
	const forceDelete = () => write(forceDeleteSql);
	/** A method only a soft-deleting Model's query has. */
	const soft = <F extends (...args: never[]) => unknown>(what: string, f: F) =>
		(ctor.softDeletes
			? f
			: () => {
					throw new Error(
						`${ctor.identifier}.query().${what}: ${ctor.identifier} isn't soft-deleting`,
					);
				}) as never;
	const query: Query<C, M, R> = {
		where: (...conditions) => next({ wheres: [...state.wheres, ...conditions] }),
		orderBy: (...orders) => next({ orders: [...state.orders, ...orders] }),
		limit: (limit) => next({ limit }),
		offset: (offset) => next({ offset }),
		pipe: (...scopes) =>
			makeQuery(
				ctor,
				scopes.reduce((current, scope) => {
					const scoped = states.get(scope(makeQuery(ctor, current)));
					if (!scoped)
						throw new Error(
							`${ctor.identifier}.query().pipe: a Scope must return the query it was given, changed`,
						);
					return scoped;
				}, state),
			),
		with: (...relations) => makeQuery(ctor, { ...state, withs: [...state.withs, ...relations] }),
		first,
		firstOrFail: () =>
			Effect.flatMap(first(), (row) =>
				Option.isSome(row)
					? Effect.succeed(row.value)
					: Effect.fail(new NotFound({ message: `No ${ctor.identifier} matches` })),
			),
		get,
		count,
		sum: (column) =>
			Effect.map(
				number("SUM")(column),
				Option.getOrElse(() => 0),
			) as Effect.Effect<number, SqlError.SqlError, R>,
		avg: (column) =>
			number("AVG")(column) as Effect.Effect<Option.Option<number>, SqlError.SqlError, R>,
		min: extreme("MIN"),
		max: extreme("MAX"),
		exists: () =>
			Effect.gen(function* () {
				const { sql, run } = yield* dbFor(ctor);
				const { where } = render(sql, ctor, state);
				const rows = yield* run(sql`SELECT 1 AS v FROM ${sql(ctor.table)}${where} LIMIT 1`);
				return rows.length > 0;
			}) as Effect.Effect<boolean, SqlError.SqlError, R>,
		pluck: (column) =>
			Effect.gen(function* () {
				const { ref, schema } = columnParts(column as Column<unknown, unknown>);
				const { sql, run } = yield* dbFor(ctor);
				const { where, rest } = render(sql, ctor, state);
				const rows = yield* run(
					sql<{ v: unknown }>`SELECT ${ref(sql)} AS v FROM ${sql(ctor.table)}${where}${rest}`,
				);
				const decode = Schema.decodeUnknownSync(schema as Schema.Codec<unknown, unknown>);
				return rows.map((row) => decode(row.v));
			}) as Effect.Effect<any, SqlError.SqlError, R>,
		update: (changes) => {
			const build = updateSql(changes as Record<string, unknown>);
			return withStatement(write(build), counted(dbKeyOf(ctor), build));
		},
		delete: () => withStatement(write(deleteSql), counted(dbKeyOf(ctor), deleteSql)),
		withTrashed: soft("withTrashed", () => next({ trashed: "with" })),
		onlyTrashed: soft("onlyTrashed", () => next({ trashed: "only" })),
		restore: soft("restore", () =>
			write(
				writeSql("restore", (sql, where) =>
					Effect.succeed(sql`UPDATE ${sql(ctor.table)} SET deleted_at = NULL${where}`),
				),
			),
		),
		forceDelete: soft("forceDelete", forceDelete),
		chunk: (size) =>
			Stream.unwrap(
				Effect.gen(function* () {
					yield* plain("chunk");
					if (!Number.isInteger(size) || size < 1)
						return yield* Effect.die(
							new Error(
								`${ctor.identifier}.query().chunk: size must be a whole number from 1, not ${size}`,
							),
						);
					return Stream.paginate(Option.none<unknown>(), (after) =>
						Effect.map(
							run(ctor, {
								...state,
								wheres: Option.isSome(after)
									? [...state.wheres, key.gt(after.value)]
									: state.wheres,
								orders: [key.asc()],
								limit: size,
							}),
							(rows) =>
								[
									rows.length ? [rows] : [],
									rows.length < size
										? Option.none()
										: Option.some(Option.some(rows.at(-1)![ctor.primaryKey])),
								] as const,
						),
					);
				}),
			) as Stream.Stream<any, SqlError.SqlError, R>,
		paginate: ({ page, perPage }) =>
			Effect.gen(function* () {
				for (const [name, value] of [
					["page", page],
					["perPage", perPage],
				] as const)
					if (!Number.isInteger(value) || value < 1)
						return yield* Effect.die(
							new Error(
								`${ctor.identifier}.query().paginate: ${name} must be a whole number from 1, not ${value}`,
							),
						);
				const total = yield* count();
				const rows = yield* run(ctor, { ...state, limit: perPage, offset: (page - 1) * perPage });
				return { rows, total, page, perPage, pages: Math.ceil(total / perPage) };
			}) as Effect.Effect<any, SqlError.SqlError, R>,
	};
	states.set(query, state);
	writes.set(query, { ctor, update: updateSql, delete: deleteSql });
	return query;
};
