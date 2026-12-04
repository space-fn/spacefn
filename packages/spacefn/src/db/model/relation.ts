import type { Option } from "effect";

/** What a relationship needs of a Model class at run time. */
export interface ModelLike {
	readonly identifier: string;
	readonly table: string;
	readonly primaryKey: string;
	readonly db: object;
	readonly fields: Readonly<Record<string, unknown>>;
	new (...args: any[]): any;
}

interface RelationBase<Kind extends string, C extends ModelLike> {
	readonly kind: Kind;
	/** A thunk, so two Models can name each other. */
	readonly related: () => C;
}

/** `Shop.products`: the rows of `C` whose `foreignKey` (default `shopId`) is this row's `localKey`. */
export interface HasMany<C extends ModelLike> extends RelationBase<"hasMany", C> {
	readonly foreignKey: string | undefined;
	readonly localKey: string | undefined;
}

/** Like `hasMany`, for at most one row. */
export interface HasOne<C extends ModelLike> extends RelationBase<"hasOne", C> {
	readonly foreignKey: string | undefined;
	readonly localKey: string | undefined;
}

/** `Product.shop`: the row of `C` whose `ownerKey` (default its id) is this row's `foreignKey` (default `shopId`). */
export interface BelongsTo<C extends ModelLike> extends RelationBase<"belongsTo", C> {
	readonly foreignKey: string | undefined;
	readonly ownerKey: string | undefined;
}

export type Relation = HasMany<any> | HasOne<any> | BelongsTo<any>;

/** What `.with(relation)` puts on each row. */
export type Loaded<R> =
	R extends HasMany<infer C>
		? readonly InstanceType<C>[]
		: R extends HasOne<infer C> | BelongsTo<infer C>
			? Option.Option<InstanceType<C>>
			: never;

export interface HasOptions {
	/** The related Model's field that holds this row's key. Default: `shopId` on a `Shop`. */
	readonly foreignKey?: string;
	/** This Model's field the foreign key holds. Default: its primary key. */
	readonly localKey?: string;
}

export interface BelongsToOptions {
	/** This Model's field that holds the related row's key. Default: `shopId` for a `Shop`. */
	readonly foreignKey?: string;
	/** The related Model's field the foreign key holds. Default: its primary key. */
	readonly ownerKey?: string;
}

export const hasMany = <C extends ModelLike>(
	related: () => C,
	options: HasOptions = {},
): HasMany<C> => ({
	kind: "hasMany",
	related,
	foreignKey: options.foreignKey,
	localKey: options.localKey,
});

export const hasOne = <C extends ModelLike>(
	related: () => C,
	options: HasOptions = {},
): HasOne<C> => ({
	kind: "hasOne",
	related,
	foreignKey: options.foreignKey,
	localKey: options.localKey,
});

export const belongsTo = <C extends ModelLike>(
	related: () => C,
	options: BelongsToOptions = {},
): BelongsTo<C> => ({
	kind: "belongsTo",
	related,
	foreignKey: options.foreignKey,
	ownerKey: options.ownerKey,
});
