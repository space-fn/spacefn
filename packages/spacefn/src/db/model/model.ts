import { DateTime, Effect, Option, Schema, type Context } from "effect";
import { Model as EffectModel, type VariantSchema } from "effect/schema";
import type { SqlError, Statement } from "effect/sql";

import { NotFound, type PayloadTooLarge, type UnsupportedMediaType } from "../../http/errors.ts";
import { defaultLocale } from "../../lang/lang.ts";
import type { BlobError, PresignedUpload } from "../../services/blob.ts";
import { AfterCommit } from "../after-commit.ts";
import { withStatement, type Statement as AtomicStatement } from "../atomic.ts";
import * as Write from "../statement.ts";
import {
	attachmentConfig,
	deleteLater,
	isPending,
	objectKeys,
	presignUpload,
	register,
	resolve,
	type AttachmentConfig,
	type AttachmentErrors,
	type AttachmentField,
	type AttachmentInput,
	type AttachmentNeeds,
	type StoredAttachment,
} from "./attachment.ts";
import {
	makeColumn,
	makeTranslatedColumn,
	snake,
	type Column,
	type Snake,
	type TranslatedColumn,
} from "./column.ts";
import { dbFor, decodeRows, makeQuery, type Query } from "./query.ts";
import type { ModelLike } from "./relation.ts";
import { translatedValue, type TranslatedField } from "./translated.ts";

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

/** Attachment fields whose column isn't a nullable JSON one. */
type NotAttachmentColumns<F, Columns> = {
	[K in keyof F & string]: F[K] extends AttachmentField<any, any>
		? Snake<K> extends keyof Columns
			? Columns[Snake<K>] extends "json?"
				? never
				: K
			: never
		: never;
}[keyof F & string];

/**
 * A type error when the Model doesn't match the schema its migrations leave, as
 * `space gen` writes it into the database class: an unknown table, a field with
 * no column, or an Attachment whose column isn't `t.attachment(…)`.
 */
type Drift<F, D, T extends string> = [TablesOf<D>] extends [never]
	? unknown
	: T extends keyof TablesOf<D>
		? [MissingColumns<F, TablesOf<D>[T]>] extends [never]
			? [NotAttachmentColumns<F, TablesOf<D>[T]>] extends [never]
				? unknown
				: {
						readonly "~drift": `${NotAttachmentColumns<F, TablesOf<D>[T]>} needs a nullable json column: t.attachment(…)`;
					}
			: { readonly "~drift": `${MissingColumns<F, TablesOf<D>[T]>} has no column in ${T}` }
		: { readonly "~drift": `no migration creates table ${T}` };

/** A type error when `softDeletes: true` has no `deletedAt` field to set. */
type SoftDrift<F, S extends boolean> = [S] extends [true]
	? "deletedAt" extends keyof F
		? unknown
		: { readonly "~drift": "softDeletes needs a deletedAt field: deletedAt: Model.DeletedAt" }
	: unknown;

export interface ModelOptions<
	D extends DbClass,
	T extends string,
	P extends string,
	S extends boolean = boolean,
> {
	/** The table its rows live in. */
	readonly table: T;
	/** The generated database class it belongs to, e.g. `PlatformDb` from `#space/db/platform`. */
	readonly db: D;
	/** The field that identifies a row. Default `id`. */
	readonly primaryKey?: P;
	/**
	 * `delete()` sets `deletedAt` instead of removing the row, and queries leave
	 * Trashed rows out unless they ask for them. Needs a `deletedAt: Model.DeletedAt` field.
	 */
	readonly softDeletes?: S;
}

/** What a bucket made with `directUploads` adds to an Attachment column. */
type AttachmentUploads<B> = B extends {
	readonly presignUpload: (...args: any) => Effect.Effect<any, any, infer R>;
}
	? {
			/**
			 * A URL for the browser to send one file to, under a key of this
			 * field, and the `token` to give `Model.Attachment.fromUpload` once it has.
			 */
			readonly presignUpload: (upload: {
				readonly filename: string;
				readonly contentType: string;
				readonly size: number;
			}) => Effect.Effect<
				PresignedUpload & { readonly key: string; readonly token: string },
				PayloadTooLarge | UnsupportedMediaType | BlobError,
				R
			>;
		}
	: {};

/** Every column of a Model, including ones whose names a static already has (`Shop.columns.name`). */
export type Columns<Self, F extends Fields> = {
	readonly [K in keyof Select<F> & string]: F[K] extends TranslatedField<infer A>
		? TranslatedColumn<Self, A>
		: F[K] extends AttachmentField<infer B, any>
			? Column<Self, TypeOf<Select<F>[K]>> & AttachmentUploads<B>
			: Column<Self, TypeOf<Select<F>[K]>>;
};

/** What only a soft-deleting Model has: `never` on any other. */
type IfSoft<S extends boolean, A> = [S] extends [true] ? A : never;

export interface ModelMethods<Self, F extends Fields, R, S extends boolean = false> {
	/** Saves `changes` and gives the row as stored. Fails with `NotFound` when the row is gone. */
	update(
		changes: Partial<Variant<"update", F>["Type"]>,
	): Effect.Effect<
		Self,
		NotFound | SqlError.SqlError | AttachmentErrors<F>,
		R | AttachmentNeeds<F>
	>;
	/**
	 * Removes the row, or on a soft-deleting Model sets its `deletedAt`. A row
	 * removed for good takes its Attachments' files with it; a Trashed one keeps them.
	 */
	delete(): Effect.Effect<void, SqlError.SqlError, R | AttachmentNeeds<F>>;
	/** Clears `deletedAt` and gives the row as stored. Fails with `NotFound` when the row is gone. */
	readonly restore: IfSoft<S, () => Effect.Effect<Self, NotFound | SqlError.SqlError, R>>;
	/** Removes the row for good, Trashed or not, and its Attachments' files. */
	readonly forceDelete: IfSoft<
		S,
		() => Effect.Effect<void, SqlError.SqlError, R | AttachmentNeeds<F>>
	>;
}

export interface ModelStatics<Self, F extends Fields, D, P extends string, S extends boolean> {
	readonly table: string;
	/** Whether `delete()` marks rows Trashed: see `ModelOptions.softDeletes`. */
	readonly softDeletes: S;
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
	/**
	 * Inserts a row from the insert fields (generated ones are left out) and gives it
	 * as stored. It is a statement too, so `atomic([...])` takes it; there an
	 * Attachment field takes a value already stored, not a file.
	 */
	create(
		input: Variant<"insert", F>["~type.make.in"],
	): Effect.Effect<
		Self,
		SqlError.SqlError | AttachmentErrors<F>,
		DbService<D> | AttachmentNeeds<F>
	> &
		AtomicStatement<Self, DbService<D>>;
	/**
	 * Inserts a row, or updates the row that has its values in the `on` columns, and gives
	 * it as stored: one statement. The update sets `update`, by default every column the
	 * insert has that an update may set, less the `on` ones. The `on` columns need a
	 * unique index.
	 *
	 * ```ts
	 * yield* Product.upsert({ sku, name, price }, { on: [Product.sku] });
	 * ```
	 *
	 * It is a statement too, so `atomic([...])` takes it.
	 */
	upsert(
		input: Variant<"insert", F>["~type.make.in"],
		options: UpsertOptions<Self>,
	): Effect.Effect<
		Self,
		SqlError.SqlError | AttachmentErrors<F>,
		DbService<D> | AttachmentNeeds<F>
	> &
		AtomicStatement<Self, DbService<D>>;
}

export interface UpsertOptions<Self> {
	/** The columns of the unique index whose clash makes it an update. */
	readonly on: readonly [Column<Self, any>, ...Column<Self, any>[]];
	/** The columns the update sets. Default: every one the insert has that an update may set. */
	readonly update?: readonly Column<Self, any>[];
}

type Base<Self, F extends Fields, D, P extends string, S extends boolean> = VariantSchema.Class<
	Self,
	F,
	Schema.Struct<Select<F>>,
	Variants,
	"select",
	ModelMethods<Self, F, DbService<D>, S>
> & { readonly [V in Variants]: Variant<V, F> } & ModelStatics<Self, F, D, P, S>;

/** A static column ref per field, `Shop.slug`, unless a static has that name already. */
type ColumnStatics<Self, F extends Fields, B> = {
	readonly [K in keyof Columns<Self, F> as K extends keyof B | keyof Function ? never : K]: Columns<
		Self,
		F
	>[K];
};

export type ModelClass<
	Self,
	F extends Fields,
	D,
	P extends string,
	S extends boolean = false,
> = Base<Self, F, D, P, S> & ColumnStatics<Self, F, Base<Self, F, D, P, S>>;

const hasDefault = (schema: Schema.Top) =>
	(schema.ast.context as { constructorDefault?: unknown } | undefined)?.constructorDefault !==
	undefined;

const toColumns = (record: Record<string, unknown>) =>
	Object.fromEntries(Object.entries(record).map(([field, value]) => [snake(field), value]));

const one = <A>(rows: readonly A[]) => rows[0] as A;

/** `deleted_at = ` now: how a soft delete marks a row Trashed. */
export const trashedNow = (sql: Statement.Constructor) =>
	Effect.map(
		DateTime.now,
		(now) => sql`deleted_at = ${Schema.encodeSync(Schema.DateTimeUtcFromString)(now)}`,
	);

/**
 * `column = ` its JSON merged with `patch` in one statement, so edits to other
 * Locales made meanwhile stay: a Locale set to `null` is removed.
 */
const merge = (
	sql: Statement.Constructor,
	column: string,
	patch: Record<string, unknown>,
): Statement.Fragment => {
	const ref = sql(column);
	const json = JSON.stringify(patch);
	return sql.onDialectOrElse({
		sqlite: () => sql`${ref} = json_patch(coalesce(${ref}, '{}'), ${json})`,
		pg: () => {
			const set = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== null));
			const removed = Object.keys(patch).filter((locale) => patch[locale] === null);
			let value = sql`coalesce(${ref}, '{}'::jsonb) || ${JSON.stringify(set)}::jsonb`;
			for (const locale of removed) value = sql`(${value}) - ${locale}::text`;
			return sql`${ref} = ${value}`;
		},
		orElse: () => sql`${ref} = json_merge_patch(coalesce(${ref}, '{}'), ${json})`,
	});
};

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
		const S extends boolean = false,
	>(
		fields: F & VariantSchema.Struct.Validate<F, Variants>,
		options: ModelOptions<D, T, P, S> & Drift<F, D, T> & SoftDrift<F, S>,
	): ModelClass<Self, F, D, P, S> => {
		const Base = EffectModel.Class<Self>(identifier)(fields as any) as any;
		const { table, db } = options;
		const softDeletes = options.softDeletes === true;
		const primaryKey = options.primaryKey ?? "id";
		const columns: Record<string, Column<unknown, unknown> | TranslatedColumn<unknown, unknown>> =
			{};
		const translated = new Set<string>();
		/** The Attachment fields, with their config and the prefix of their keys. */
		const attachments = new Map<string, { config: AttachmentConfig; prefix: string }>();
		for (const [field, schema] of Object.entries(Base.fields as Record<string, Schema.Top>)) {
			const value = translatedValue((fields as Record<string, unknown>)[field]);
			const config = attachmentConfig((fields as Record<string, unknown>)[field]);
			if (value) translated.add(field);
			columns[field] = value
				? makeTranslatedColumn(table, field, value)
				: makeColumn(table, field, schema);
			if (config) {
				const prefix = `${table}/${snake(field)}/`;
				attachments.set(field, { config, prefix });
				register(prefix, config);
				Object.assign(columns[field], {
					presignUpload: (upload: { filename: string; contentType: string; size: number }) =>
						presignUpload(config, prefix, upload),
				});
			}
		}
		/**
		 * `values` with each Attachment still to write checked and written, and the
		 * keys written, to delete when the row isn't saved after all.
		 */
		const writeAttachments = (values: unknown) =>
			Effect.gen(function* () {
				const out = { ...(values as Record<string, unknown>) };
				const written: { config: AttachmentConfig; key: string }[] = [];
				for (const [field, { config, prefix }] of attachments) {
					if (!isPending(out[field])) continue;
					const result = yield* resolve(config, prefix, out[field] as AttachmentInput);
					out[field] = result.value;
					if (result.written) written.push({ config, key: result.written });
				}
				return { values: out, written };
			});
		/** Deletes what `writeAttachments` wrote, when `effect` fails. */
		const undoWrites = <A, E, R>(
			written: readonly { config: AttachmentConfig; key: string }[],
			effect: Effect.Effect<A, E, R>,
		) =>
			written.length === 0
				? effect
				: effect.pipe(
						Effect.onError(() =>
							Effect.forEach(written, ({ config, key }) => deleteLater(config, [key], undefined), {
								discard: true,
							}),
						),
					);
		/** Deletes the files `row`'s Attachments held, with their Variants, once the transaction commits. */
		const dropAttachments = (row: Record<string, unknown>, only?: ReadonlySet<string>) =>
			Effect.gen(function* () {
				const later = yield* AfterCommit;
				for (const [field, { config }] of attachments) {
					if (only && !only.has(field)) continue;
					const text = row[snake(field)];
					if (typeof text !== "string") continue;
					const { key } = JSON.parse(text) as StoredAttachment;
					yield* deleteLater(config, objectKeys(config, key), later);
				}
			});
		/** Dies when a Translated field would be left without the default Locale's value. */
		const requireDefault = (what: string, values: Record<string, unknown>) =>
			Effect.gen(function* () {
				const locale = yield* defaultLocale;
				for (const field of translated)
					if (field in values && (values[field] as Record<string, unknown>)[locale] == null)
						return yield* Effect.die(
							new Error(`${identifier}.${what}: ${field} needs its ${locale} value`),
						);
			});
		const keyColumn = () => columns[primaryKey] as Column<unknown, unknown>;
		const fail = (what: string) => (cause: unknown) =>
			Effect.die(new Error(`${identifier}.${what}: the values don't fit the Model`, { cause }));
		const encodeKey = (key: unknown) =>
			Schema.encodeSync(Base.fields[primaryKey] as Schema.Codec<unknown, unknown>)(key);

		Object.defineProperties(Base, {
			table: { value: table },
			softDeletes: { value: softDeletes },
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
					return makeQuery(this).where(keyColumn().eq(key)).first();
				},
			},
			findOrFail: {
				value: function (this: ModelLike, key: unknown) {
					return makeQuery(this).where(keyColumn().eq(key)).firstOrFail();
				},
			},
			create: {
				value: function (this: Insertable, input: unknown) {
					return withStatement(create(this, input), Write.insert(this as never, input as never));
				},
			},
			upsert: {
				value: function (this: Insertable, input: unknown, options: UpsertOptions<unknown>) {
					return withStatement(
						upsert(this, input, options),
						Write.upsert(this as never, input as never, options as never),
					);
				},
			},
		});
		type Insertable = ModelLike & {
			insert: Schema.Top;
			update: Schema.Struct<Schema.Struct.Fields>;
		};
		/** The insert fields made from `input`, as columns and values. */
		const insertRow = (ctor: Insertable, input: unknown, what: string) =>
			Effect.gen(function* () {
				const made = yield* ctor.insert.makeEffect(input as never).pipe(Effect.catch(fail(what)));
				const pending = Object.keys(made as object).filter((field) =>
					isPending((made as Record<string, unknown>)[field]),
				);
				if (pending.length)
					return yield* Effect.die(
						new Error(`${identifier}.${what}: ${pending.join(", ")} wasn't written first`),
					);
				yield* requireDefault(what, made as Record<string, unknown>);
				const row = yield* Schema.encodeEffect(
					ctor.insert as Schema.Codec<unknown, Record<string, unknown>>,
				)(made).pipe(Effect.catch(fail(what)));
				return row;
			});
		const create = (ctor: Insertable, input: unknown) =>
			Effect.gen(function* () {
				const { sql, run } = yield* dbFor(ctor);
				const { values: written, written: keys } = yield* writeAttachments(input);
				return yield* undoWrites(
					keys,
					Effect.gen(function* () {
						const values = toColumns(yield* insertRow(ctor, written, "create"));
						// A row of only generated columns has nothing to list.
						const insert = Object.keys(values).length
							? sql.insert(values)
							: sql.literal("DEFAULT VALUES");
						const rows = yield* run(sql`INSERT INTO ${sql(table)} ${insert} RETURNING *`);
						return one(yield* decodeRows(ctor, rows));
					}),
				);
			});
		/** `INSERT … ON CONFLICT … DO UPDATE … RETURNING *`: one upsert, as SQL. */
		const upsertSql = (
			ctor: Insertable,
			sql: Statement.Constructor,
			input: unknown,
			options: UpsertOptions<unknown>,
		) =>
			Effect.gen(function* () {
				const row = yield* insertRow(ctor, input, "upsert");
				const on = options.on.map((column) => column.field);
				const updates =
					options.update?.map((column) => column.field) ??
					Object.keys(row).filter((field) => field in ctor.update.fields && !on.includes(field));
				for (const field of [...on, ...updates])
					if (!(field in row))
						return yield* Effect.die(
							new Error(`${identifier}.upsert: ${field} isn't a value the insert has`),
						);
				// An update that sets nothing still sets a key, so RETURNING gives the row.
				const sets = (updates.length ? updates : on.slice(0, 1)).map(
					(field) => sql`${sql(snake(field))} = excluded.${sql(snake(field))}`,
				);
				return sql`INSERT INTO ${sql(table)} ${sql.insert(toColumns(row))} ON CONFLICT (${sql.csv(
					on.map((field) => sql`${sql(snake(field))}`),
				)}) DO UPDATE SET ${sql.csv(sets)} RETURNING *`;
			});
		const upsert = (ctor: Insertable, input: unknown, options: UpsertOptions<unknown>) =>
			Effect.gen(function* () {
				const { sql, run } = yield* dbFor(ctor);
				const { values, written } = yield* writeAttachments(input);
				return yield* undoWrites(
					written,
					Effect.gen(function* () {
						const rows = yield* run(yield* upsertSql(ctor, sql, values, options));
						return one(yield* decodeRows(ctor, rows));
					}),
				);
			});
		Object.defineProperty(Base, "~spacefn/upsert", {
			value: function (
				this: Insertable,
				sql: Statement.Constructor,
				input: unknown,
				options: UpsertOptions<unknown>,
			) {
				return upsertSql(this, sql, input, options);
			},
		});
		/**
		 * The `SET` of a bulk update: `changes`, and the fields that set themselves
		 * (`updatedAt`). A Translated field is merged, as on an instance.
		 */
		const sets = (sql: Statement.Constructor, changes: Record<string, unknown>) =>
			Effect.gen(function* () {
				for (const field of attachments.keys())
					if (field in changes)
						return yield* Effect.die(
							new Error(
								`${identifier}.query().update: set ${field}, an Attachment, on each row with update()`,
							),
						);
				const fields = (Base.update as Schema.Struct<Schema.Struct.Fields>).fields;
				const picked = Object.fromEntries(
					Object.entries(fields).filter(
						([field, schema]) => field in changes || hasDefault(schema as Schema.Top),
					),
				);
				const struct = Schema.Struct(picked);
				const made = yield* struct
					.makeEffect(changes as never)
					.pipe(Effect.catch(fail("query().update")));
				const locale = yield* defaultLocale;
				for (const field of translated)
					if (field in changes && (changes[field] as Record<string, unknown>)[locale] === null)
						return yield* Effect.die(
							new Error(`${identifier}.query().update: ${field} needs its ${locale} value`),
						);
				const row = yield* Schema.encodeEffect(
					struct as unknown as Schema.Codec<unknown, Record<string, unknown>>,
				)(made).pipe(Effect.catch(fail("query().update")));
				const plain = Object.fromEntries(
					Object.entries(row).filter(([field]) => !translated.has(field)),
				);
				const out: Statement.Fragment[] = [];
				if (Object.keys(plain).length) out.push(sql`${sql.update(toColumns(plain))}`);
				for (const field of translated)
					if (field in row) out.push(merge(sql, snake(field), JSON.parse(row[field] as string)));
				if (out.length === 0)
					return yield* Effect.die(
						new Error(`${identifier}.query().update: there is nothing to set`),
					);
				return out;
			});
		Object.defineProperty(Base, "~spacefn/sets", { value: sets });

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
					return softDeletes ? trash(this) : remove(this);
				},
			},
			...(softDeletes && {
				restore: {
					value: function (this: Record<string, unknown>) {
						return restore(this);
					},
				},
				forceDelete: {
					value: function (this: Record<string, unknown>) {
						return remove(this);
					},
				},
			}),
		});
		const update = (self: Record<string, unknown>, changes: Record<string, unknown>) =>
			Effect.gen(function* () {
				const { sql, run } = yield* dbFor(self.constructor as ModelLike);
				const replaced = new Set([...attachments.keys()].filter((field) => field in changes));
				if (replaced.size === 0) return yield* updateRow(self, changes);
				// What the row holds now, not what the instance read: its files go once the new ones are in.
				const old = yield* run(
					sql`SELECT ${sql.csv([...replaced].map((field) => sql`${sql(snake(field))}`))} FROM ${sql(table)} WHERE ${keyOf(sql, self)}`,
				);
				const { values, written } = yield* writeAttachments(changes);
				const updated = yield* undoWrites(written, updateRow(self, values));
				if (old[0]) yield* dropAttachments(old[0] as Record<string, unknown>, replaced);
				return updated;
			});
		const updateRow = (self: Record<string, unknown>, changes: Record<string, unknown>) => {
			const ctor = self.constructor as ModelLike & {
				update: Schema.Struct<Schema.Struct.Fields>;
			};
			return Effect.gen(function* () {
				const { sql, run } = yield* dbFor(ctor);
				const input: Record<string, unknown> = {};
				for (const [field, schema] of Object.entries(ctor.update.fields))
					if (field in changes) input[field] = changes[field];
					else if (!translated.has(field) && !hasDefault(schema as Schema.Top))
						input[field] = self[field];
				const made = yield* ctor.update
					.makeEffect(input as never)
					.pipe(Effect.catch(fail("update")));
				const patches: Record<string, unknown> = {};
				for (const field of translated)
					if (field in made) patches[field] = (made as Record<string, unknown>)[field];
				yield* requireDefault(
					"update",
					Object.fromEntries(
						Object.entries(patches).map(([field, patch]) => [
							field,
							{ ...(self[field] as object), ...(patch as object) },
						]),
					),
				);
				const row = yield* Schema.encodeEffect(
					ctor.update as unknown as Schema.Codec<unknown, Record<string, unknown>>,
				)(made).pipe(Effect.catch(fail("update")));
				const sets: Statement.Fragment[] = [];
				// Only what changed, and what sets itself (`updatedAt`): the instance may be stale,
				// and writing its other fields back would undo an edit made since it was read.
				const plain = Object.fromEntries(
					Object.entries(row).filter(
						([field]) =>
							!translated.has(field) &&
							(field in changes || hasDefault(ctor.update.fields[field] as Schema.Top)),
					),
				);
				if (Object.keys(plain).length) sets.push(sql`${sql.update(toColumns(plain))}`);
				for (const field of Object.keys(patches))
					sets.push(merge(sql, snake(field), JSON.parse(row[field] as string)));
				const key = sql`${sql(snake(primaryKey))} = ${encodeKey(self[primaryKey])}`;
				const rows = yield* run(
					sets.length
						? sql`UPDATE ${sql(table)} SET ${sql.csv(sets)} WHERE ${key} RETURNING *`
						: sql`SELECT * FROM ${sql(table)} WHERE ${key}`,
				);
				// Deleted since this instance was read.
				if (rows.length === 0)
					return yield* Effect.fail(
						new NotFound({ message: `That ${identifier} is not there any more` }),
					);
				return one(yield* decodeRows(ctor, rows));
			});
		};
		const keyOf = (sql: Statement.Constructor, self: Record<string, unknown>) =>
			sql`${sql(snake(primaryKey))} = ${encodeKey(self[primaryKey])}`;
		const remove = (self: Record<string, unknown>) =>
			Effect.gen(function* () {
				const { sql, run } = yield* dbFor(self.constructor as ModelLike);
				if (attachments.size === 0) {
					yield* run(sql`DELETE FROM ${sql(table)} WHERE ${keyOf(sql, self)}`);
					return;
				}
				const rows = yield* run(
					sql`DELETE FROM ${sql(table)} WHERE ${keyOf(sql, self)} RETURNING ${sql.csv(
						[...attachments.keys()].map((field) => sql`${sql(snake(field))}`),
					)}`,
				);
				for (const row of rows) yield* dropAttachments(row as Record<string, unknown>);
			});
		/** Sets `deletedAt`, unless the row is Trashed already. */
		const trash = (self: Record<string, unknown>) =>
			Effect.gen(function* () {
				const { sql, run } = yield* dbFor(self.constructor as ModelLike);
				yield* run(
					sql`UPDATE ${sql(table)} SET ${yield* trashedNow(sql)} WHERE ${keyOf(sql, self)} AND deleted_at IS NULL`,
				);
			});
		const restore = (self: Record<string, unknown>) =>
			Effect.gen(function* () {
				const ctor = self.constructor as ModelLike;
				const { sql, run } = yield* dbFor(ctor);
				const rows = yield* run(
					sql`UPDATE ${sql(table)} SET deleted_at = NULL WHERE ${keyOf(sql, self)} RETURNING *`,
				);
				if (rows.length === 0)
					return yield* Effect.fail(
						new NotFound({ message: `That ${identifier} is not there any more` }),
					);
				return one(yield* decodeRows(ctor, rows));
			});
		return Base;
	};
