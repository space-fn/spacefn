/**
 * Policies: who may do what to one Model, in one place. A Policy's `can` is a
 * Check, so it goes in `access` as any Check does; `authorize` and `allows`
 * ask it inside a handler, for the signed-in user.
 */
import { Effect, Option } from "effect";

import { Forbidden, NotFound, type Unauthorized } from "../http/errors.ts";
import type { Check, User } from "../ui/access.ts";
import { Auth } from "./auth.ts";

/** What a rule answers: an `A`, or an Effect of one. */
type Answer<A, E, R> = A | Effect.Effect<A, E, R>;

/** What a rule and `before` get: the signed-in user, always set, and the Model. */
export interface RuleInput<M> {
	readonly user: User;
	readonly model: M;
}

/** One Action's rule: whether `user` may do it to `model`. */
export type Rule<M, E = never, R = never> = (input: RuleInput<M>) => Answer<boolean, E, R>;

/** Decides first for every Action: `true` allows, `false` denies, `undefined` falls through to the Action. */
export type Before<M, E = never, R = never> = (
	input: RuleInput<M>,
) => Answer<boolean | undefined, E, R>;

/** A Policy's rules: one per Action, and `before`. */
export type Rules<M, Key extends PropertyKey> = {
	readonly [K in Key]: K extends "before" ? Before<M, any, any> : Rule<M, any, any>;
};

/** The errors, or the requirements, the rules' Effects may have. */
type Ran<T, Pick extends "E" | "R"> = {
	[K in keyof T]: T[K] extends (...args: any) => infer O
		? O extends Effect.Effect<any, infer E, infer R>
			? Pick extends "E"
				? E
				: R
			: never
		: never;
}[keyof T];

/**
 * Where a Check's loader finds the Model: from the payload on a Command, from
 * the params on a Page. It answers the Model or an `Option` of it, or an Effect of either.
 */
export type Loader<M, Input, Params> = (input: {
	readonly user: User;
	readonly payload: Input;
	readonly params: Params;
}) => Answer<M | Option.Option<M>, unknown, any>;

/** Whom `authorize` and `allows` ask for, instead of the signed-in user. */
export interface ForUser {
	readonly user: User;
}

/** The rules for one Model, from {@link Policy.make}. `Action` is its keys but `before`. */
export interface Policy<M, Action extends string, E = never, R = never> {
	/**
	 * A Check for `access`: loads the Model, then asks the rule. No row
	 * (`Option.none()`) is a 404, and the rule's `false` a 403.
	 *
	 * ```ts
	 * access: { authenticated: PostPolicy.can("update", ({ payload }) => Post.find(payload.id)) },
	 * access: { authenticated: PostPolicy.can("update", ({ params }) => params.post) }, // a Page
	 * ```
	 */
	readonly can: <Input = any, Params = any>(
		action: Action,
		load: Loader<M, Input, Params>,
	) => Check<User, Input, Params>;
	/**
	 * Fails with `Forbidden` unless the signed-in user may do `action` to
	 * `model`; nobody signed in is `Unauthorized`. Pass `{ user }` to ask for
	 * someone else.
	 */
	readonly authorize: {
		(action: Action, model: M): Effect.Effect<void, Forbidden | Unauthorized | E, R | Auth>;
		(action: Action, model: M, options: ForUser): Effect.Effect<void, Forbidden | E, R>;
	};
	/**
	 * Whether the signed-in user may do `action` to `model`; nobody signed in
	 * may not. Pass `{ user }` to ask for someone else.
	 */
	readonly allows: {
		(action: Action, model: M): Effect.Effect<boolean, E, R | Auth>;
		(action: Action, model: M, options: ForUser): Effect.Effect<boolean, E, R>;
	};
}

const run = <A, E, R>(answer: Answer<A, E, R>): Effect.Effect<A, E, R> =>
	Effect.isEffect(answer) ? answer : Effect.succeed(answer);

const make = <M, const T extends Record<string, (input: RuleInput<M>) => unknown>>(
	_model: abstract new (...args: any) => M,
	rules: T & Rules<M, keyof T>,
): Policy<M, Exclude<keyof T, "before"> & string, Ran<T, "E">, Ran<T, "R">> => {
	type E = Ran<T, "E">;
	type R = Ran<T, "R">;
	const table = rules as unknown as Record<string, Rule<M, E, R>> & {
		readonly before?: Before<M, E, R>;
	};
	const decide = (action: string, user: User, model: M) =>
		Effect.gen(function* () {
			if (table.before) {
				const first = yield* run(table.before({ user, model }));
				if (first !== undefined) return first;
			}
			return yield* run(table[action]!({ user, model }));
		});
	const allows = (action: string, model: M, options?: ForUser) =>
		options
			? decide(action, options.user, model)
			: Effect.flatMap(Auth.userOption, (user) =>
					Option.isSome(user) ? decide(action, user.value, model) : Effect.succeed(false),
				);
	const authorize = (action: string, model: M, options?: ForUser) =>
		Effect.gen(function* () {
			const user = options ? options.user : yield* Auth.user;
			if (!(yield* decide(action, user, model))) return yield* new Forbidden({});
		});
	return {
		can: (action, load) => (input) =>
			Effect.gen(function* () {
				const loaded = yield* run(load(input));
				const model = Option.isOption(loaded) ? loaded : Option.some(loaded);
				if (Option.isNone(model)) return yield* new NotFound({});
				return yield* decide(action, input.user, model.value);
			}),
		authorize: authorize as never,
		allows: allows as never,
	};
};

/**
 * Declares a Model's Policy: one rule per Action, plus an optional `before`.
 * Rules get `({ user, model })` and answer a boolean or an Effect of one;
 * `user` is always set, since Policies decide only for signed-in users. An
 * Action the Policy doesn't declare is a type error.
 *
 * ```ts
 * export const PostPolicy = Policy.make(Post, {
 * 	before: ({ user }) => (Role.of(user).includes("admin") ? true : undefined),
 * 	view: ({ user, model }) => model.published || model.authorId === user.id,
 * 	update: ({ user, model }) => model.authorId === user.id,
 * });
 *
 * yield* PostPolicy.authorize("update", post); // Forbidden, for the signed-in user
 * ```
 */
export const Policy = { make } as const;
