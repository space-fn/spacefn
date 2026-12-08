import { Effect, Option, Predicate, type Tracer } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";

import { Auth } from "../auth/auth.ts";
import { Forbidden, NotFound, Unauthorized } from "../errors.ts";
import type { Access, User } from "../ui/access.ts";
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
 * The first half of `access`: the signed-in user, or `Unauthorized` where one
 * is required. Pages and Endpoints load their params between this and
 * {@link runCheck}.
 */
export const checkSignedIn = (
	access: Access<unknown, unknown>,
): Effect.Effect<User | undefined, Unauthorized> =>
	Effect.gen(function* () {
		const user = yield* currentUser;
		if (access !== "anyone" && typeof access !== "function" && user === undefined)
			return yield* new Unauthorized({ message: "Sign in first" });
		return user;
	});

/**
 * The second half of `access`: its Check, if any. `false` is `Forbidden`, a
 * `NotFound` stays one (a Policy's loader found no row), any other failure is
 * a defect.
 */
export const runCheck = (
	access: Access<unknown, unknown>,
	input: { readonly user: User | undefined; readonly payload: unknown; readonly params?: unknown },
): Effect.Effect<void, Forbidden | NotFound> =>
	Effect.gen(function* () {
		if (access === "anyone" || access === "authenticated") return;
		const check = (typeof access === "function" ? access : access.authenticated) as (
			input: unknown,
		) => Effect.Effect<boolean, unknown>;
		const allowed = yield* check(input).pipe(
			Effect.catch((error) =>
				Predicate.isTagged(error, "NotFound") ? Effect.fail(error as NotFound) : Effect.die(error),
			),
		);
		if (!allowed) return yield* new Forbidden({});
	});

/**
 * Checks `access` for a payload and gives the signed-in user: no user where
 * one is required is `Unauthorized`, a Check that answers `false` is
 * `Forbidden`, and one that finds no row is `NotFound`. Any other failure is
 * a defect.
 */
export const checkAccess = <P>(
	access: Access<P>,
	payload: P,
): Effect.Effect<User | undefined, Unauthorized | Forbidden | NotFound> =>
	Effect.gen(function* () {
		const loose = access as Access<unknown, unknown>;
		const user = yield* checkSignedIn(loose);
		yield* runCheck(loose, { user, payload });
		return user;
	});

/** Where a visitor goes when a Page needs a signed-in user: `make:auth`'s login Page. */
export const LOGIN_PATH = "/login";

/**
 * Sends a visitor to {@link LOGIN_PATH} with `?to=` the page they asked for,
 * so the login Page can bring them back once they are signed in.
 */
export const toLogin = (url: string) => {
	const asked = new URL(url, "http://localhost");
	const back = asked.pathname + asked.search;
	const location =
		back === "/" || asked.pathname === LOGIN_PATH
			? LOGIN_PATH
			: `${LOGIN_PATH}?to=${encodeURIComponent(back)}`;
	return HttpServerResponse.redirect(location, { status: 303 });
};

/**
 * Middleware for a `_middleware.ts`: every route and Page in its folder needs
 * a signed-in user. Nobody signed in is sent to {@link LOGIN_PATH} on a GET,
 * with `?to=` the page, as a Page would send them, and gets a 401 otherwise.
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
		if (request.method === "GET") return toLogin(request.url);
		return yield* new Unauthorized({ message: "Sign in first" });
	}),
);
