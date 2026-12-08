import type { Effect, Option } from "effect";
import type { SqlError } from "effect/sql";

import type { Snake } from "./column.ts";
import type { DbService } from "./model.ts";
import { attach, detach, sync } from "./pivot.ts";

/** What a relationship needs of a Model class at run time. */
export interface ModelLike {
	readonly identifier: string;
	readonly table: string;
	readonly primaryKey: string;
	readonly db: object;
	readonly fields: Readonly<Record<string, unknown>>;
	/** Whether rows are soft-deleted: queries then leave Trashed rows out. */
	readonly softDeletes?: boolean;
	new (...args: any[]): any;
}

/** A field of Model class `C`: what a relation key names. */
export type FieldOf<C extends ModelLike> = Extract<keyof C["fields"], string>;

/** The type of `C`'s primary key: what `attach` and `sync` take. */
export type KeyOf<C extends ModelLike> = InstanceType<C>[C["primaryKey"]];

interface RelationBase<Kind extends string, C extends ModelLike> {
	readonly kind: Kind;
	/** A thunk, so two Models can name each other. */
	readonly related: () => C;
}

/** `Shop.products`: the rows of `C` whose `foreignKey` (default `shopId`) is this row's `localKey`. */
export interface HasMany<
	C extends ModelLike,
	FK extends string | undefined = string | undefined,
	LK extends string | undefined = string | undefined,
> extends RelationBase<"hasMany", C> {
	readonly foreignKey: FK;
	readonly localKey: LK;
}

/** Like `hasMany`, for at most one row. */
export interface HasOne<
	C extends ModelLike,
	FK extends string | undefined = string | undefined,
	LK extends string | undefined = string | undefined,
> extends RelationBase<"hasOne", C> {
	readonly foreignKey: FK;
	readonly localKey: LK;
}

/** `Product.shop`: the row of `C` whose `ownerKey` (default its id) is this row's `foreignKey` (default `shopId`). */
export interface BelongsTo<
	C extends ModelLike,
	FK extends string | undefined = string | undefined,
	OK extends string | undefined = string | undefined,
> extends RelationBase<"belongsTo", C> {
	readonly foreignKey: FK;
	readonly ownerKey: OK;
}

/**
 * `Product.tags`: the rows of `C` linked to this row through the Pivot table
 * `pivot`, which holds this row's key in `foreignKey` (default `productId`) and
 * the related row's key in `relatedKey` (default `tagId`).
 */
export interface BelongsToMany<C extends ModelLike, P extends string = string> extends RelationBase<
	"belongsToMany",
	C
> {
	readonly pivot: P;
	readonly foreignKey: string | undefined;
	readonly relatedKey: string | undefined;
	/** Links `parent` to the rows of `C` with these keys. A link that exists already stays as it is. */
	readonly attach: (
		parent: object,
		keys: readonly KeyOf<C>[],
	) => Effect.Effect<void, SqlError.SqlError, DbService<C["db"]>>;
	/** Unlinks `parent` from the rows of `C` with these keys, or from every row when `keys` is left out. */
	readonly detach: (
		parent: object,
		keys?: readonly KeyOf<C>[],
	) => Effect.Effect<void, SqlError.SqlError, DbService<C["db"]>>;
	/**
	 * Links `parent` to exactly the rows of `C` with these keys. It inserts the new
	 * links, then deletes the others: a failure halfway leaves extra links, never missing ones.
	 */
	readonly sync: (
		parent: object,
		keys: readonly KeyOf<C>[],
	) => Effect.Effect<void, SqlError.SqlError, DbService<C["db"]>>;
}

export type Relation = HasMany<any> | HasOne<any> | BelongsTo<any> | BelongsToMany<any>;

/**
 * A relation `.with` can load on a query of Model class `C`: the keys it names
 * on `C` are fields of `C`.
 */
export type RelationOf<C extends ModelLike> =
	| HasMany<any, any, FieldOf<C> | undefined>
	| HasOne<any, any, FieldOf<C> | undefined>
	| BelongsTo<any, FieldOf<C> | undefined, any>
	| BelongsToMany<any>;

/** What `.with(relation)` puts on each row. */
export type Loaded<R> = R extends HasMany<infer C, any, any> | BelongsToMany<infer C, any>
	? readonly InstanceType<C>[]
	: R extends HasOne<infer C, any, any> | BelongsTo<infer C, any, any>
		? Option.Option<InstanceType<C>>
		: never;

export interface HasOptions<C extends ModelLike, FK extends string, LK extends string> {
	/** The related Model's field that holds this row's key. Default: `shopId` on a `Shop`. */
	readonly foreignKey?: FK & FieldOf<C>;
	/** This Model's field the foreign key holds. Default: its primary key. */
	readonly localKey?: LK;
}

export interface BelongsToOptions<C extends ModelLike, FK extends string, OK extends string> {
	/** This Model's field that holds the related row's key. Default: `shopId` for a `Shop`. */
	readonly foreignKey?: FK;
	/** The related Model's field the foreign key holds. Default: its primary key. */
	readonly ownerKey?: OK & FieldOf<C>;
}

type TablesOf<D> = DbService<D> extends { readonly "~spacefn/tables": infer T } ? T : never;

/**
 * A type error when the Pivot isn't in the schema the migrations leave, as
 * `space gen` writes it: an unknown table, or a key with no column in it.
 */
type PivotDrift<D, P extends string, Keys extends string> = [TablesOf<D>] extends [never]
	? unknown
	: P extends keyof TablesOf<D>
		? [Exclude<Snake<Keys>, keyof TablesOf<D>[P]>] extends [never]
			? unknown
			: { readonly "~drift": `${Exclude<Snake<Keys>, keyof TablesOf<D>[P]>} has no column in ${P}` }
		: { readonly "~drift": `no migration creates table ${P}` };

export interface BelongsToManyOptions<P extends string, FK extends string, RK extends string> {
	/** The Pivot table that links the two Models. Its name is required. */
	readonly pivot: P;
	/** The Pivot's field that holds this row's key. Default: `productId` on a `Product`. */
	readonly foreignKey?: FK;
	/** The Pivot's field that holds the related row's key. Default: `tagId` for a `Tag`. */
	readonly relatedKey?: RK;
}

export const hasMany = <
	C extends ModelLike,
	const FK extends string | undefined = undefined,
	const LK extends string | undefined = undefined,
>(
	related: () => C,
	options: HasOptions<C, FK & string, LK & string> = {},
): HasMany<C, FK, LK> => ({
	kind: "hasMany",
	related,
	foreignKey: options.foreignKey as FK,
	localKey: options.localKey as LK,
});

export const hasOne = <
	C extends ModelLike,
	const FK extends string | undefined = undefined,
	const LK extends string | undefined = undefined,
>(
	related: () => C,
	options: HasOptions<C, FK & string, LK & string> = {},
): HasOne<C, FK, LK> => ({
	kind: "hasOne",
	related,
	foreignKey: options.foreignKey as FK,
	localKey: options.localKey as LK,
});

export const belongsTo = <
	C extends ModelLike,
	const FK extends string | undefined = undefined,
	const OK extends string | undefined = undefined,
>(
	related: () => C,
	options: BelongsToOptions<C, FK & string, OK & string> = {},
): BelongsTo<C, FK, OK> => ({
	kind: "belongsTo",
	related,
	foreignKey: options.foreignKey as FK,
	ownerKey: options.ownerKey as OK,
});

/**
 * A many-to-many relation through a Pivot: a table that holds only the two keys.
 * A link that carries data of its own is a Model, reached with `hasMany`.
 *
 * ```ts
 * static tags = Model.belongsToMany(() => Tag, { pivot: "product_tags" });
 * ```
 */
export const belongsToMany = <
	C extends ModelLike,
	const P extends string,
	const FK extends string = never,
	const RK extends string = never,
>(
	related: () => C,
	options: BelongsToManyOptions<P, FK, RK> & PivotDrift<C["db"], P, FK | RK>,
): BelongsToMany<C, P> => {
	const relation: BelongsToMany<C, P> = {
		kind: "belongsToMany",
		related,
		pivot: options.pivot,
		foreignKey: options.foreignKey,
		relatedKey: options.relatedKey,
		attach: (parent, keys) => attach(relation, parent, keys) as never,
		detach: (parent, keys) => detach(relation, parent, keys) as never,
		sync: (parent, keys) => sync(relation, parent, keys) as never,
	};
	return relation;
};
