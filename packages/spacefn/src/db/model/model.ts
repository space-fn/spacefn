import { Effect, Option, Schema, type Context } from "effect";
import { Model as EffectModel, type VariantSchema } from "effect/schema";
import type { SqlError } from "effect/sql";

import type { NotFound } from "../../errors.ts";
import { makeColumn, snake, type Column, type Snake } from "./column.ts";
import { decodeRows, makeQuery, sqlFor, type Query } from "./query.ts";
import type { ModelLike } from "./relation.ts";

type Variants = "select" | "insert" | "update" | "json" | "jsonCreate" | "jsonUpdate";
type Fields = VariantSchema.Struct.Fields;
type Select<F extends Fields> = VariantSchema.ExtractFields<"select", F, true>;
type Variant<V extends Variants, F extends Fields> = VariantSchema.Extract<
	V,
	VariantSchema.Struct<F>
>;
type TypeOf<S> = S extends Schema.Top ? S["Type"] : never;

/** A generated database class, such as `PlatformDb`. */
type DbClass = Context.Key<any, any>;
/** The service a Model's queries need: its database. */
export type DbService<D> = D extends Context.Key<infer I, any> ? I : never;
type TablesOf<D> = DbService<D> extends { readonly "~spacefn/tables": infer T } ? T : never;

type MissingColumns<F, Columns> = {
	[K in keyof F & string]: Snake<K> extends keyof Columns ? never : K;
}[keyof F & string];

/**
 * A type error when the Model doesn't match the schema its migrations leave, as
 * `space gen` writes it into the database class: an unknown table, or a field with no column.
 */
type Drift<F, D, T extends string> = [TablesOf<D>] extends [never]
	? unknown
	: T extends keyof TablesOf<D>
		? [MissingColumns<F, TablesOf<D>[T]>] extends [never]
			? unknown
			: { readonly "~drift": `${MissingColumns<F, TablesOf<D>[T]>} has no column in ${T}` }
		: { readonly "~drift": `no migration creates table ${T}` };

export interface ModelOptions<D extends DbClass, T extends string, P extends string> {
	/** The table its rows live in. */
	readonly table: T;
	/** The generated database class it belongs to, e.g. `PlatformDb` from `#space/db/platform`. */
	readonly db: D;
	/** The field that identifies a row. Default `id`. */
	readonly primaryKey?: P;
}

/** Every column of a Model, including ones whose names a static already has (`Shop.columns.name`). */
export type Columns<Self, F extends Fields> = {
	readonly [K in keyof Select<F> & string]: Column<Self, TypeOf<Select<F>[K]>>;
};

export interface ModelMethods<Self, F extends Fields, R> {
	/** Saves `changes` and gives the row as stored. */
	update(changes: Partial<Variant<"update", F>["Type"]>): Effect.Effect<Self, SqlError.SqlError, R>;
	delete(): Effect.Effect<void, SqlError.SqlError, R>;
}

export interface ModelStatics<Self, F extends Fields, D, P extends string> {
	readonly table: string;
	readonly db: D;
	readonly primaryKey: P;
	readonly columns: Columns<Self, F>;
	query<C extends ModelLike>(this: C): Query<C, InstanceType<C>, DbService<D>>;
	find(
		key: TypeOf<Select<F>[P & keyof Select<F>]>,
	): Effect.Effect<Option.Option<Self>, SqlError.SqlError, DbService<D>>;
	findOrFail(
		key: TypeOf<Select<F>[P & keyof Select<F>]>,
	): Effect.Effect<Self, NotFound | SqlError.SqlError, DbService<D>>;
	/** Inserts a row from the insert fields (generated ones are left out) and gives it as stored. */
	create(
		input: Variant<"insert", F>["~type.make.in"],
	): Effect.Effect<Self, SqlError.SqlError, DbService<D>>;
}

type Base<Self, F extends Fields, D, P extends string> = VariantSchema.Class<
	Self,
	F,
	Schema.Struct<Select<F>>,
	Variants,
	"select",
	ModelMethods<Self, F, DbService<D>>
> & { readonly [V in Variants]: Variant<V, F> } & ModelStatics<Self, F, D, P>;

/** A static column ref per field, `Shop.slug`, unless a static has that name already. */
type ColumnStatics<Self, F extends Fields, B> = {
	readonly [K in keyof Columns<Self, F> as K extends keyof B | keyof Function ? never : K]: Columns<
		Self,
		F
	>[K];
};

export type ModelClass<Self, F extends Fields, D, P extends string> = Base<Self, F, D, P> &
	ColumnStatics<Self, F, Base<Self, F, D, P>>;

const hasDefault = (schema: Schema.Top) =>
	(schema.ast.context as { constructorDefault?: unknown } | undefined)?.constructorDefault !==
	undefined;

const toColumns = (record: Record<string, unknown>) =>
	Object.fromEntries(Object.entries(record).map(([field, value]) => [snake(field), value]));

const one = <A>(rows: readonly A[]) => rows[0] as A;

/**
 * A Model: an Effect `Model.Class` whose rows live in `table` of database `db`.
 *
 * ```ts
 * export class Shop extends Model.Class<Shop>("Shop")(
 * 	{ id: Model.Id, slug: Schema.String, name: Schema.String },
 * 	{ table: "shops", db: PlatformDb },
 * ) {
 * 	static products = Model.hasMany(() => Product);
 * }
 * ```
 *
 * Field names are camelCase; their columns are snake_case.
 */
export const Class =
	<Self = never>(identifier: string) =>
	<
		const F extends Fields,
		D extends DbClass,
		const T extends string,
		const P extends keyof F & string = "id" & keyof F,
	>(
		fields: F & VariantSchema.Struct.Validate<F, Variants>,
		options: ModelOptions<D, T, P> & Drift<F, D, T>,
	): ModelClass<Self, F, D, P> => {
		const Base = EffectModel.Class<Self>(identifier)(fields as any) as any;
		const { table, db } = options;
		const primaryKey = options.primaryKey ?? "id";
		const columns: Record<string, Column<unknown, unknown>> = {};
		for (const [field, schema] of Object.entries(Base.fields as Record<string, Schema.Top>))
			columns[field] = makeColumn(table, field, schema);
		const fail = (what: string) => (cause: unknown) =>
			Effect.die(new Error(`${identifier}.${what}: the values don't fit the Model`, { cause }));
		const encodeKey = (key: unknown) =>
			Schema.encodeSync(Base.fields[primaryKey] as Schema.Codec<unknown, unknown>)(key);

		Object.defineProperties(Base, {
			table: { value: table },
			db: { value: db },
			primaryKey: { value: primaryKey },
			columns: { value: columns },
			query: {
				value: function (this: ModelLike) {
					return makeQuery(this);
				},
			},
			find: {
				value: function (this: ModelLike, key: unknown) {
					return makeQuery(this).where(columns[primaryKey]!.eq(key)).first();
				},
			},
			findOrFail: {
				value: function (this: ModelLike, key: unknown) {
					return makeQuery(this).where(columns[primaryKey]!.eq(key)).firstOrFail();
				},
			},
			create: {
				value: function (this: ModelLike & { insert: Schema.Top }, input: unknown) {
					return create(this, input);
				},
			},
		});
		const create = (ctor: ModelLike & { insert: Schema.Top }, input: unknown) =>
			Effect.gen(function* () {
				const sql = yield* sqlFor(ctor);
				const made = yield* ctor.insert
					.makeEffect(input as never)
					.pipe(Effect.catch(fail("create")));
				const row = yield* Schema.encodeEffect(
					ctor.insert as Schema.Codec<unknown, Record<string, unknown>>,
				)(made).pipe(Effect.catch(fail("create")));
				const values = toColumns(row);
				// A row of only generated columns has nothing to list.
				const insert = Object.keys(values).length
					? sql.insert(values)
					: sql.literal("DEFAULT VALUES");
				const rows = yield* sql`INSERT INTO ${sql(table)} ${insert} RETURNING *`;
				return one(yield* decodeRows(ctor, rows));
			});
		for (const field of Object.keys(columns))
			if (!(field in Base)) Object.defineProperty(Base, field, { value: columns[field] });

		Object.defineProperties(Base.prototype, {
			update: {
				value: function (this: Record<string, unknown>, changes: Record<string, unknown>) {
					return update(this, changes);
				},
			},
			delete: {
				value: function (this: Record<string, unknown>) {
					return remove(this);
				},
			},
		});
		const update = (self: Record<string, unknown>, changes: Record<string, unknown>) => {
			const ctor = self.constructor as ModelLike & {
				update: Schema.Struct<Schema.Struct.Fields>;
			};
			return Effect.gen(function* () {
				const sql = yield* sqlFor(ctor);
				const input: Record<string, unknown> = {};
				for (const [field, schema] of Object.entries(ctor.update.fields))
					if (field in changes) input[field] = changes[field];
					else if (!hasDefault(schema as Schema.Top)) input[field] = self[field];
				const made = yield* ctor.update
					.makeEffect(input as never)
					.pipe(Effect.catch(fail("update")));
				const row = yield* Schema.encodeEffect(
					ctor.update as unknown as Schema.Codec<unknown, Record<string, unknown>>,
				)(made).pipe(Effect.catch(fail("update")));
				const rows =
					yield* sql`UPDATE ${sql(table)} SET ${sql.update(toColumns(row))} WHERE ${sql(snake(primaryKey))} = ${encodeKey(self[primaryKey])} RETURNING *`;
				return one(yield* decodeRows(ctor, rows));
			});
		};
		const remove = (self: Record<string, unknown>) =>
			Effect.gen(function* () {
				const sql = yield* sqlFor(self.constructor as ModelLike);
				yield* sql`DELETE FROM ${sql(table)} WHERE ${sql(snake(primaryKey))} = ${encodeKey(self[primaryKey])}`;
			});
		return Base;
	};
