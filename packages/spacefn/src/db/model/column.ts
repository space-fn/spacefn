import { Schema } from "effect";
import type { Statement } from "effect/sql";

import { localeKey } from "./translated.ts";

/** `createdAt` gives `created_at`: a Model's field names map to snake_case columns. */
export const snake = (name: string): string => name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** `createdAt` gives `"created_at"`, at the type level. */
export type Snake<S extends string> = S extends `${infer H}${infer T}`
	? `${H extends Lowercase<H> ? H : `_${Lowercase<H>}`}${Snake<T>}`
	: S;

/** `Shop` gives `shop`: the start of a default foreign key, `shopId`. */
export const camel = (name: string): string => name.charAt(0).toLowerCase() + name.slice(1);

type Render = (sql: Statement.Constructor) => Statement.Fragment;

/**
 * `text` with `%`, `_` and `\` escaped, to put in a `LIKE` pattern that ends
 * in `ESCAPE '\'`: a search for `50%` then finds only rows with "50%".
 * A column's `contains`, `startsWith` and `endsWith` do both.
 */
export const escapeLike = (text: string): string => text.replace(/[\\%_]/g, "\\$&");

/** A `WHERE` clause for rows of `M`, from a column such as `Shop.slug.eq(slug)`. */
export interface Condition<M> {
	readonly "~model"?: M;
	readonly render: Render;
}

/** An `ORDER BY` term for rows of `M`: `Shop.columns.name.asc()`. */
export interface Order<M> {
	readonly "~model"?: M;
	readonly render: Render;
}

/**
 * One column of a Model, as a static (`Shop.slug`) or in `Shop.columns`.
 * Values are encoded with the field's schema, so `Shop.open.eq(true)` binds `1` on SQLite.
 */
export interface Column<M, A> {
	readonly field: string;
	readonly column: string;
	readonly eq: (value: A) => Condition<M>;
	readonly ne: (value: A) => Condition<M>;
	readonly gt: (value: A) => Condition<M>;
	readonly gte: (value: A) => Condition<M>;
	readonly lt: (value: A) => Condition<M>;
	readonly lte: (value: A) => Condition<M>;
	readonly in: (values: readonly A[]) => Condition<M>;
	/** `LIKE` with the pattern as it is: a `%` or `_` in it is a wildcard. For a user's text, `contains`. */
	readonly like: (pattern: string) => Condition<M>;
	/** Rows whose value has `text` in it, a `%` or `_` of the text included as written. */
	readonly contains: (text: string) => Condition<M>;
	readonly startsWith: (text: string) => Condition<M>;
	readonly endsWith: (text: string) => Condition<M>;
	readonly isNull: () => Condition<M>;
	readonly isNotNull: () => Condition<M>;
	readonly asc: () => Order<M>;
	readonly desc: () => Order<M>;
}

/**
 * A Translated column, as a static (`Product.title`) or in `Product.columns`.
 * `.in("fr")` is its French value, to filter or sort by.
 */
export interface TranslatedColumn<M, A> {
	readonly field: string;
	readonly column: string;
	readonly in: (locale: string) => Column<M, A>;
}

export const makeColumn = <M, A>(
	table: string,
	field: string,
	schema: Schema.Top,
): Column<M, A> => {
	const column = snake(field);
	return expression(field, column, schema, (sql) => sql`${sql(`${table}.${column}`)}`);
};

/** `table.field`'s value in one Locale, from its JSON column. Postgres compares it as text. */
export const makeTranslatedColumn = <M, A>(
	table: string,
	field: string,
	schema: Schema.Top,
): TranslatedColumn<M, A> => {
	const column = snake(field);
	return {
		field,
		column,
		in: (locale) => {
			const key = localeKey(locale);
			return expression(field, column, schema, (sql) => {
				const ref = sql(`${table}.${column}`);
				return sql.onDialectOrElse({
					sqlite: () => sql`json_extract(${ref}, ${`$."${key}"`})`,
					pg: () => sql`(${ref} ->> ${key}::text)`,
					orElse: () => sql`json_unquote(json_extract(${ref}, ${`$."${key}"`}))`,
				});
			});
		},
	};
};

/**
 * The longest `IN` list sent as one parameter per value. D1 and Durable Object
 * SQLite take 100 parameters a query, so a longer list goes as one JSON array
 * on SQLite. Postgres takes 65,535 parameters and keeps the plain list.
 */
const IN_LIST_MAX = 30;

const sqlite = (sql: Statement.Constructor) =>
	sql.onDialectOrElse({ sqlite: () => true, orElse: () => false });

/** A value JSON carries as it is: SQLite reads it back as the same text or number. */
const jsonScalar = (value: unknown) =>
	value === null ||
	typeof value === "string" ||
	(typeof value === "number" && Number.isFinite(value));

/** What a column renders as, and its field's schema: for aggregates and `pluck`. */
const parts = new WeakMap<object, { readonly schema: Schema.Top; readonly ref: Render }>();

export const columnParts = (column: Column<unknown, unknown>) => {
	const found = parts.get(column);
	if (!found) throw new Error(`${column.field}: that isn't a Model's column`);
	return found;
};

const expression = <M, A>(
	field: string,
	column: string,
	schema: Schema.Top,
	ref: Render,
): Column<M, A> => {
	const encode = Schema.encodeSync(schema as Schema.Codec<A, unknown>);
	const compare =
		(op: string) =>
		(value: A): Condition<M> => ({
			render: (sql) => sql`${ref(sql)} ${sql.literal(op)} ${encode(value)}`,
		});
	const is = (op: string) => (): Condition<M> => ({
		render: (sql) => sql`${ref(sql)} ${sql.literal(op)}`,
	});
	const literally = (pattern: string): Condition<M> => ({
		render: (sql) => sql`${ref(sql)} LIKE ${pattern} ESCAPE '\\'`,
	});
	const order = (dir: string) => (): Order<M> => ({
		render: (sql) => sql`${ref(sql)} ${sql.literal(dir)}`,
	});
	const result: Column<M, A> = {
		field,
		column,
		eq: compare("="),
		ne: compare("<>"),
		gt: compare(">"),
		gte: compare(">="),
		lt: compare("<"),
		lte: compare("<="),
		in: (values) => ({
			render: (sql) => {
				if (values.length === 0) return sql.literal("1 = 0");
				const encoded = values.map((v) => encode(v));
				return encoded.length > IN_LIST_MAX && sqlite(sql) && encoded.every(jsonScalar)
					? sql`${ref(sql)} IN (SELECT value FROM json_each(${JSON.stringify(encoded)}))`
					: sql`${ref(sql)} IN ${sql.in(encoded)}`;
			},
		}),
		like: (pattern) => ({ render: (sql) => sql`${ref(sql)} LIKE ${pattern}` }),
		contains: (text) => literally(`%${escapeLike(text)}%`),
		startsWith: (text) => literally(`${escapeLike(text)}%`),
		endsWith: (text) => literally(`%${escapeLike(text)}`),
		isNull: is("IS NULL"),
		isNotNull: is("IS NOT NULL"),
		asc: order("ASC"),
		desc: order("DESC"),
	};
	parts.set(result, { schema, ref });
	return result;
};

/** Rows where every condition holds. */
export const and = <M>(...conditions: readonly Condition<M>[]): Condition<M> => ({
	render: (sql) => sql.and(conditions.map((c) => c.render(sql))),
});

/** Rows where any condition holds. */
export const or = <M>(...conditions: readonly Condition<M>[]): Condition<M> => ({
	render: (sql) => sql.or(conditions.map((c) => c.render(sql))),
});
