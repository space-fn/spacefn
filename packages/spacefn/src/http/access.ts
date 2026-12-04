import { Effect, Option, type Tracer } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";

import { Auth } from "../auth/auth.ts";
import { Forbidden, Unauthorized } from "../errors.ts";
import type { Access, Policy, User } from "../ui/access.ts";
import { middleware } from "./middleware.ts";

/** The signed-in user of the request in context, if any: nobody without `Auth`. */
export const currentUser: Effect.Effect<User | undefined> = Effect.gen(function* () {
	const auth = yield* Effect.serviceOption(Auth);
	if (Option.isNone(auth)) return undefined;
	const user = Option.getOrUndefined(yield* auth.value.current) as User | undefined;
	const id = (user as { readonly id?: unknown } | undefined)?.id;
	if (typeof id === "string" || typeof id === "number") yield* annotateUser(String(id));
	return user;
});

/** Puts `user.id` on the current span and the ones around it, up to the request's. */
const annotateUser = (id: string) =>
	Effect.matchEffect(Effect.currentSpan, {
		onFailure: () => Effect.void,
		onSuccess: (span) =>
			Effect.sync(() => {
				let current: Tracer.AnySpan | undefined = span;
				while (current && current._tag === "Span") {
					current.attribute("user.id", id);
					current = Option.getOrUndefined(current.parent);
				}
			}),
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
		if (typeof access !== "function" && user === undefined)
			return yield* new Unauthorized({ message: "Sign in first" });
		if (access === "authenticated") return user;
		const policy = (typeof access === "function" ? access : access.authenticated) as Policy<
			User | undefined,
			P
		>;
		const allowed = yield* (policy({ user, payload }) as Effect.Effect<boolean, unknown>).pipe(
			Effect.orDie,
		);
		if (!allowed) return yield* new Forbidden({});
		return user;
	});

/** Where a visitor goes when a Page needs a signed-in user: `make:auth`'s login Page. */
export const LOGIN_PATH = "/login";

/**
 * Middleware for a `_middleware.ts`: every route and Page in its folder needs
 * a signed-in user. Nobody signed in is sent to {@link LOGIN_PATH} on a GET,
 * as a Page would send them, and gets a 401 otherwise.
 *
 * ```ts
 * // app/routes/admin/_middleware.ts
 * export default authenticated;
 * ```
 */
export const authenticated = middleware((next) =>
	Effect.gen(function* () {
		if ((yield* currentUser) !== undefined) return yield* next;
		const request = yield* HttpServerRequest.HttpServerRequest;
		if (request.method === "GET") return HttpServerResponse.redirect(LOGIN_PATH, { status: 303 });
		return yield* new Unauthorized({ message: "Sign in first" });
	}),
);
