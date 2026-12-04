import { Schema } from "effect";
import type { Statement } from "effect/sql";

/** `createdAt` gives `created_at`: a Model's field names map to snake_case columns. */
export const snake = (name: string): string => name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** `createdAt` gives `"created_at"`, at the type level. */
export type Snake<S extends string> = S extends `${infer H}${infer T}`
	? `${H extends Lowercase<H> ? H : `_${Lowercase<H>}`}${Snake<T>}`
	: S;

/** `Shop` gives `shop`: the start of a default foreign key, `shopId`. */
export const camel = (name: string): string => name.charAt(0).toLowerCase() + name.slice(1);

type Render = (sql: Statement.Constructor) => Statement.Fragment;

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
	readonly like: (pattern: string) => Condition<M>;
	readonly isNull: () => Condition<M>;
	readonly isNotNull: () => Condition<M>;
	readonly asc: () => Order<M>;
	readonly desc: () => Order<M>;
}

export const makeColumn = <M, A>(
	table: string,
	field: string,
	schema: Schema.Top,
): Column<M, A> => {
	const column = snake(field);
	const encode = Schema.encodeSync(schema as Schema.Codec<A, unknown>);
	const ref = (sql: Statement.Constructor) => sql(`${table}.${column}`);
	const compare =
		(op: string) =>
		(value: A): Condition<M> => ({
			render: (sql) => sql`${ref(sql)} ${sql.literal(op)} ${encode(value)}`,
		});
	const is = (op: string) => (): Condition<M> => ({
		render: (sql) => sql`${ref(sql)} ${sql.literal(op)}`,
	});
	const order = (dir: string) => (): Order<M> => ({
		render: (sql) => sql`${ref(sql)} ${sql.literal(dir)}`,
	});
	return {
		field,
		column,
		eq: compare("="),
		ne: compare("<>"),
		gt: compare(">"),
		gte: compare(">="),
		lt: compare("<"),
		lte: compare("<="),
		in: (values) => ({
			render: (sql) =>
				values.length === 0
					? sql.literal("1 = 0")
					: sql`${ref(sql)} IN ${sql.in(values.map((v) => encode(v)))}`,
		}),
		like: (pattern) => ({ render: (sql) => sql`${ref(sql)} LIKE ${pattern}` }),
		isNull: is("IS NULL"),
		isNotNull: is("IS NOT NULL"),
		asc: order("ASC"),
		desc: order("DESC"),
	};
};

/** Rows where every condition holds. */
export const and = <M>(...conditions: readonly Condition<M>[]): Condition<M> => ({
	render: (sql) => sql.and(conditions.map((c) => c.render(sql))),
});

/** Rows where any condition holds. */
export const or = <M>(...conditions: readonly Condition<M>[]): Condition<M> => ({
	render: (sql) => sql.or(conditions.map((c) => c.render(sql))),
});
