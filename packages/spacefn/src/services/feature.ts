/**
 * Features: named switches, resolved once per scope (a user, a team) and
 * stored on Kv, that server code checks before taking a new path.
 *
 * ```ts
 * export const NewCheckout = Feature.make("new-checkout", {
 * 	for: User,
 * 	resolve: (user) => user.email.endsWith("@acme.test"),
 * });
 *
 * if (yield* Feature.active(NewCheckout, user)) ...
 * ```
 *
 * `space feature:activate new-checkout` turns it on for everyone, and
 * `--for <key>` for one scope.
 */
import { Effect, Option } from "effect";

import { Kv, type KvError } from "./kv.ts";

/** Where everyone's value is stored: it overrides every scope's. No scope's key can spell it. */
const EVERYONE = "*";

const FEATURE = "~spacefn/Feature";

/** What decides a Feature for a scope the first time it is checked. */
export type Resolve<S, E, R> = (scope: S) => boolean | Effect.Effect<boolean, E, R>;

/** A Model class or a Schema, whose instances or values are a Feature's scopes. */
export type ScopeOf<S> = (abstract new (...args: any) => S) | { readonly Type: S };

export interface FeatureOptions<S, E, R> {
	/** The kind of scope it is decided for, e.g. the `User` Model or a Schema. Only its type is used. */
	readonly for: ScopeOf<S>;
	/** Decides it for a scope that has no stored value yet. Default: off. */
	readonly resolve?: Resolve<S, E, R>;
	/** A scope's key in storage. Default: its `id`. */
	readonly key?: (scope: S) => string;
}

export interface Feature<S = unknown, E = never, R = never> {
	readonly [FEATURE]: {
		readonly name: string;
		readonly resolve: Resolve<S, E, R>;
		readonly key: (scope: S) => string;
	};
	readonly name: string;
}

const defaultKey = (scope: unknown) => {
	const id = (scope as { readonly id?: unknown } | null)?.id;
	if (typeof id === "string" || typeof id === "number" || typeof id === "bigint") return `${id}`;
	throw new Error("Feature: the scope has no id; pass key: (scope) => ... to Feature.make");
};

/** A Feature named `name`, decided per scope of `options.for` by `options.resolve`. */
export const make = <S, E = never, R = never>(
	name: string,
	options: FeatureOptions<S, E, R>,
): Feature<S, E, R> => ({
	name,
	[FEATURE]: {
		name,
		resolve: options.resolve ?? (() => false),
		key: options.key ?? defaultKey,
	},
});

/** `:` separates the parts of a key and `*` is everyone, so a name or a scope key holds neither as typed. */
const part = (text: string) =>
	text.replace(/[%:*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);

/** The Kv key of a Feature's value for a scope's key, or for everyone without one. */
export const storageKey = (name: string, scope?: string) =>
	`feature:${part(name)}:${scope === undefined ? EVERYONE : part(scope)}`;

const read = (key: string) =>
	Kv.use((kv) => kv.get(key)).pipe(Effect.map(Option.map((value) => value === "1")));

const write = (key: string, active: boolean) => Kv.use((kv) => kv.set(key, active ? "1" : "0"));

/**
 * Whether `feature` is on for `scope`: everyone's value if one was set, then
 * the value stored for the scope, else what `resolve` decides, stored so it
 * is decided once.
 */
export const active = <S, E, R>(
	feature: Feature<S, E, R>,
	scope: S,
): Effect.Effect<boolean, E | KvError, R | Kv> =>
	Effect.gen(function* () {
		const { name, resolve, key } = feature[FEATURE];
		const everyone = yield* read(storageKey(name));
		if (Option.isSome(everyone)) return everyone.value;
		const own = storageKey(name, key(scope));
		const stored = yield* read(own);
		if (Option.isSome(stored)) return stored.value;
		const decided = resolve(scope);
		const value = typeof decided === "boolean" ? decided : yield* decided;
		yield* write(own, value);
		return value;
	});

/** Turns `feature` on for `scope`, or for everyone without one. */
export const activate = <S>(
	feature: Feature<S, any, any>,
	scope?: S,
): Effect.Effect<void, KvError, Kv> =>
	write(
		storageKey(feature.name, scope === undefined ? undefined : feature[FEATURE].key(scope)),
		true,
	);

/** Turns `feature` off for `scope`, or for everyone without one. */
export const deactivate = <S>(
	feature: Feature<S, any, any>,
	scope?: S,
): Effect.Effect<void, KvError, Kv> =>
	write(
		storageKey(feature.name, scope === undefined ? undefined : feature[FEATURE].key(scope)),
		false,
	);

/**
 * Drops the value stored for `scope`, so `resolve` decides it again; without
 * one, drops everyone's value, so each scope's own counts again.
 */
export const forget = <S>(
	feature: Feature<S, any, any>,
	scope?: S,
): Effect.Effect<void, KvError, Kv> =>
	Kv.use((kv) =>
		kv.delete(
			storageKey(feature.name, scope === undefined ? undefined : feature[FEATURE].key(scope)),
		),
	);

/**
 * Sets a Feature by name, as `space feature:activate` does: `scope` is a
 * scope's key, or everyone when undefined. `undefined` for `active` forgets.
 */
export const setByName = (
	name: string,
	scope: string | undefined,
	value: boolean | undefined,
): Effect.Effect<void, KvError, Kv> => {
	const key = storageKey(name, scope);
	return value === undefined ? Kv.use((kv) => kv.delete(key)) : write(key, value);
};

/** Features: `Feature.make`, then `Feature.active(F, user)` where the new path starts. */
export const Feature = { make, active, activate, deactivate, forget } as const;
