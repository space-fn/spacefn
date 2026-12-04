import { Context, Effect, Option } from "effect";
import { HttpServerRequest } from "effect/http";

import { Forbidden, Unauthorized } from "../errors.ts";
import type { Access, User } from "../ui/access.ts";

/**
 * Who is signed in, for `access`. Provide it in the entry's `services`, e.g.
 * with `sessionAuth(...).layer`. Without it nobody is: `"authenticated"`
 * refuses every request.
 */
export class CurrentUser extends Context.Service<
	CurrentUser,
	{
		readonly user: Effect.Effect<
			Option.Option<unknown>,
			unknown,
			HttpServerRequest.HttpServerRequest
		>;
	}
>()("spacefn/CurrentUser") {}

/** The signed-in user of the request in context, if any. A failed lookup is a defect. */
export const currentUser: Effect.Effect<User | undefined> = Effect.gen(function* () {
	const current = yield* Effect.serviceOption(CurrentUser);
	const request = yield* Effect.serviceOption(HttpServerRequest.HttpServerRequest);
	if (Option.isNone(current) || Option.isNone(request)) return undefined;
	const found = yield* current.value.user.pipe(
		Effect.provideService(HttpServerRequest.HttpServerRequest, request.value),
		Effect.orDie,
	);
	return Option.getOrUndefined(found) as User | undefined;
});

/**
 * Checks `access` for a payload and gives the signed-in user: no user where
 * one is required is `Unauthorized`, a policy that answers `false` is
 * `Forbidden`. A policy that fails is a defect.
 */
export const checkAccess = <P>(
	access: Access<P>,
	payload: P,
): Effect.Effect<User | undefined, Unauthorized | Forbidden> =>
	Effect.gen(function* () {
		const user = yield* currentUser;
		if (access === "anyone") return user;
		if (access === "authenticated") {
			if (user === undefined) return yield* new Unauthorized({ message: "Sign in first" });
			return user;
		}
		const allowed = yield* (access({ user, payload }) as Effect.Effect<boolean, unknown>).pipe(
			Effect.orDie,
		);
		if (!allowed) return yield* new Forbidden({});
		return user;
	});
