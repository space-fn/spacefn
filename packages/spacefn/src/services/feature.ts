/**
 * Features: named switches, resolved once per scope (a user, a team) and
 * stored on Kv, that server code checks before taking a new path.
 *
 * ```ts
 * export const NewCheckout = Feature.make("new-checkout", {
 * 	per: User,
 * 	resolve: (user) => user.email.endsWith("@acme.test"),
 * });
 *
 * if (yield* NewCheckout.active(user)) ...
 * ```
 *
 * `space feature:activate new-checkout` turns it on for everyone, and
 * `--for <key>` for one scope.
 */
import { Effect, Option } from "effect";
import { HttpServerRequest } from "effect/http";

import { Kv, type KvError } from "./kv.ts";

/** Where everyone's value is stored: it overrides every scope's. No scope's key can spell it. */
const EVERYONE = "*";

const FEATURE = "~spacefn/Feature";

/** What decides a Feature for a scope the first time it is checked. */
export type Resolve<S, E, R> = (scope: S) => boolean | Effect.Effect<boolean, E, R>;

/** A Model class or a Schema, whose instances or values are a Feature's scopes. */
export type ScopeOf<S> = (abstract new (...args: any) => S) | { readonly Type: S };

export interface FeatureOptions<S, E, R> {
	/** The kind of scope it is decided per, e.g. the `User` Model or a Schema. Only its type is used. */
	readonly per: ScopeOf<S>;
	/** Decides it for a scope that has no stored value yet. Default: off. */
	readonly resolve?: Resolve<S, E, R>;
	/** A scope's key in storage. Default: its `id`. */
	readonly key?: (scope: S) => string;
	/**
	 * Stores what `resolve` decides, so a scope keeps its first answer: right for
	 * a rollout. `false` for a gate that follows your data, such as a plan:
	 * `resolve` decides on each request, and only `activate` and `deactivate`
	 * are stored, winning over it. Default `true`.
	 */
	readonly remember?: boolean;
}

export interface Feature<Name extends string = string, S = unknown, E = never, R = never> {
	readonly [FEATURE]: {
		readonly name: string;
		readonly resolve: Resolve<S, E, R>;
		readonly key: (scope: S) => string;
		readonly remember: boolean;
	};
	readonly name: Name;
	/**
	 * Whether it is on for `scope`: everyone's value if one was set, then the
	 * value stored for the scope, else what `resolve` decides, stored so it is
	 * decided once (unless `remember: false`). A request gets the same answer
	 * each time it asks. When Kv can't be reached, the answer is `resolve`'s,
	 * unsaved, and a warning is logged: a check doesn't fail the request.
	 */
	readonly active: (scope: S) => Effect.Effect<boolean, E, R | Kv>;
	/** Turns it on for `scope`, or for everyone without one. */
	readonly activate: (scope?: S) => Effect.Effect<void, KvError, Kv>;
	/** Turns it off for `scope`, or for everyone without one. */
	readonly deactivate: (scope?: S) => Effect.Effect<void, KvError, Kv>;
	/**
	 * Drops the value stored for `scope`, so `resolve` decides it again; without
	 * one, drops everyone's value, so each scope's own counts again.
	 */
	readonly delete: (scope?: S) => Effect.Effect<void, KvError, Kv>;
}

const defaultKey = (scope: unknown) => {
	const id = (scope as { readonly id?: unknown } | null)?.id;
	if (typeof id === "string" || typeof id === "number" || typeof id === "bigint") return `${id}`;
	throw new Error("Feature: the scope has no id; pass key: (scope) => ... to Feature.make");
};

/** `:` separates the parts of a key and `*` is everyone, so a name or a scope key holds neither as typed. */
const part = (text: string) =>
	text.replace(/[%:*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);

/** The Kv key of a Feature's value for a scope's key, or for everyone without one. */
export const storageKey = (name: string, scope?: string) =>
	`feature:${part(name)}:${scope === undefined ? EVERYONE : part(scope)}`;

const read = (key: string) =>
	Kv.use((kv) => kv.get(key)).pipe(Effect.map(Option.map((value) => value === "1")));

const write = (key: string, active: boolean) => Kv.use((kv) => kv.set(key, active ? "1" : "0"));

/** What each request has been told so far, so it hears one answer per Feature and scope. */
const answers = new WeakMap<object, Map<string, boolean>>();

/** This request's answers, or nothing outside a request (a Job, a console command). */
const told = Effect.map(Effect.serviceOption(HttpServerRequest.HttpServerRequest), (request) => {
	if (Option.isNone(request)) return undefined;
	const seen = answers.get(request.value) ?? new Map<string, boolean>();
	answers.set(request.value, seen);
	return seen;
});

/** After a write: what this request was told may no longer hold. */
const changed = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
	Effect.tap(effect, () => Effect.map(told, (seen) => seen?.clear()));

/** Whether a Feature is on for `scope`; see {@link Feature}'s `active`. */
const active = <S, E, R>(
	feature: Feature<string, S, E, R>[typeof FEATURE],
	scope: S,
): Effect.Effect<boolean, E, R | Kv> =>
	Effect.gen(function* () {
		const { name, resolve, key, remember } = feature;
		const own = storageKey(name, key(scope));
		const seen = yield* told;
		const before = seen?.get(own);
		if (before !== undefined) return before;
		const down = (error: KvError) =>
			Effect.as(
				Effect.logWarning(
					`Feature ${name}: Kv failed on ${error.operation}, so resolve decides and nothing is stored`,
					error.cause,
				),
				"down" as const,
			);
		const stored = yield* Effect.gen(function* () {
			const everyone = yield* read(storageKey(name));
			return Option.isSome(everyone) ? everyone : yield* read(own);
		}).pipe(Effect.catchTag("KvError", down));
		let value: boolean;
		if (stored !== "down" && Option.isSome(stored)) value = stored.value;
		else {
			const decided = resolve(scope);
			value = typeof decided === "boolean" ? decided : yield* decided;
			if (remember && stored !== "down")
				yield* write(own, value).pipe(Effect.catchTag("KvError", down));
		}
		seen?.set(own, value);
		return value;
	});

/** Where `feature`'s value for `scope` is stored, or everyone's without one. */
const keyOf = <S>(feature: Feature<string, S, any, any>[typeof FEATURE], scope: S | undefined) =>
	storageKey(feature.name, scope === undefined ? undefined : feature.key(scope));

/** A Feature named `name`, decided per scope of `options.per` by `options.resolve`. */
const make = <const Name extends string, S, E = never, R = never>(
	name: Name,
	options: FeatureOptions<S, E, R>,
): Feature<Name, S, E, R> => {
	const state = {
		name,
		resolve: options.resolve ?? (() => false),
		key: options.key ?? defaultKey,
		remember: options.remember ?? true,
	};
	return {
		name,
		[FEATURE]: state,
		active: (scope) => active(state, scope),
		activate: (scope) => write(keyOf(state, scope), true).pipe(changed),
		deactivate: (scope) => write(keyOf(state, scope), false).pipe(changed),
		delete: (scope) => Kv.use((kv) => kv.delete(keyOf(state, scope))).pipe(changed),
	};
};

/**
 * Sets a Feature by name, as `space feature:activate` does: `scope` is a
 * scope's key, or everyone when undefined. `undefined` for `active` deletes it.
 */
export const setByName = (
	name: string,
	scope: string | undefined,
	value: boolean | undefined,
): Effect.Effect<void, KvError, Kv> => {
	const key = storageKey(name, scope);
	return value === undefined ? Kv.use((kv) => kv.delete(key)) : write(key, value);
};

/** Features: `Feature.make`, then `F.active(user)` where the new path starts. */
export const Feature = { make } as const;
