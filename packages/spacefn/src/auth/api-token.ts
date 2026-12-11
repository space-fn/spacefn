/**
 * API tokens: a client sends one as `Authorization: Bearer <token>` instead of
 * the session cookie. They live in the table `Auth.session({ tokens })` names,
 * and only their SHA-256 is kept.
 */
import { Effect, Option } from "effect";

import type { Forbidden } from "../http/errors.ts";
import type { Ability, Check, User } from "../ui/access.ts";
import { Auth, type TokenInfo, type TokenOptions } from "./auth.ts";

/**
 * Issues an API token for `user`. Give it to them now: only its hash is kept.
 * Called in a request that a token signed in, it fails with `Forbidden` (a
 * 403) for abilities that token lacks, and the new token expires no later
 * than that one.
 *
 * ```ts
 * const token = yield* ApiToken.issue({ user, abilities: ["orders:read"], name: "CI" });
 * ```
 */
const issue = (
	options: TokenOptions & { readonly user: User },
): Effect.Effect<string, Forbidden, Auth> => Auth.use((auth) => auth.token(options.user, options));

/**
 * The API tokens of `user`, for a page where they manage them: each one's
 * `id`, `name`, `abilities`, `expiresAt` and `lastUsedAt`. The `id` is the
 * token's hash, which signs nobody in, so it can be shown.
 */
const list = (user: User): Effect.Effect<readonly TokenInfo[], never, Auth> =>
	Auth.use((auth) => auth.tokens(user));

/** Revokes one API token of `user`, by the `id` `ApiToken.list` gives. */
const revoke = (user: User, id: string): Effect.Effect<void, never, Auth> =>
	Auth.use((auth) => auth.revokeToken(user, id));

/** Revokes every API token of `user`. */
const revokeAll = (user: User): Effect.Effect<void, never, Auth> =>
	Auth.use((auth) => auth.revokeTokens(user));

/**
 * `access` for a signed-in user whose request may do `ability`: an API
 * token that lists it, or a session, which may do everything. Nobody signed
 * in is a 401; a token without the ability is a 403.
 *
 * ```ts
 * export default Endpoint.get({ access: ApiToken.can("orders:read") }).handle(...)
 * ```
 */
const can = (ability: Ability): { readonly authenticated: Check<User, unknown> } => ({
	authenticated: () =>
		Effect.flatMap(Effect.serviceOption(Auth), (auth) =>
			Option.isSome(auth) ? auth.value.can(ability) : Effect.succeed(false),
		),
});

/** Issues, lists, revokes and checks API tokens, typed by `Register`'s `abilities`. */
export const ApiToken = { issue, list, revoke, revokeAll, can } as const;
