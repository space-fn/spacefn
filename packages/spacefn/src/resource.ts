import { Predicate } from "effect";

/**
 * The kinds of **Resource** an `infra/` file declares. Each kind becomes
 * Alchemy resources through the App's Platform.
 */
export type ResourceKind =
	| "env"
	| "database"
	| "queue"
	| "bucket"
	| "mailer"
	| "inbox"
	| "observe"
	| "clickhouse"
	| "docs";

/**
 * Type-level identity of a Resource's service: what an Effect that uses the
 * Resource needs, e.g. `ResourceId<"env:GREETING">`. `App.make` reads these
 * out of the App's routes and entry to check its `uses`.
 */
export interface ResourceId<Key extends string> {
	readonly "~spacefn/resource": Key;
}

/** What codegen and the Platforms read off a Resource value. */
export interface ResourceInfo<
	Kind extends ResourceKind = ResourceKind,
	Name extends string = string,
> {
	readonly kind: Kind;
	readonly name: Name;
	readonly key: `${Kind}:${Name}`;
}

export const INFRA = "~spacefn/infra";

/** A Resource value from an `infra/` file. */
export interface Resource<Info extends ResourceInfo = ResourceInfo> {
	readonly [INFRA]: Info;
}

export const resourceInfo = <Kind extends ResourceKind, Name extends string, Extra extends object>(
	kind: Kind,
	name: Name,
	extra: Extra,
): ResourceInfo<Kind, Name> & Extra => ({ kind, name, key: `${kind}:${name}`, ...extra });

export const isResource = (value: unknown): value is Resource =>
	(Predicate.isObject(value) || Predicate.isFunction(value)) && INFRA in value;
