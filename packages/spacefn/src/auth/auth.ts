/**
 * The `Auth` Capability: who is signed in, from a session cookie, or an API
 * token as `Authorization: Bearer`, and the user Model. The entry provides it
 * with `Auth.session({ user: User })`; handlers read the user with
 * `yield* Auth.user`.
 */
import { Clock, Context, Duration, Effect, Layer, Option, Schema } from "effect";
import { HttpEffect, HttpServerRequest, HttpServerResponse } from "effect/http";
import type { SqlError } from "effect/sql";

import type { DbService } from "../db/model/model.ts";
import { sqlFor } from "../db/model/query.ts";
import type { ModelLike } from "../db/model/relation.ts";
import { Forbidden, SpaceError, Unauthorized } from "../errors.ts";
import type { Ability, Check, User } from "../ui/access.ts";
import { fromBase64Url, randomBytes, toBase64Url } from "./encoding.ts";

const TOKEN_BYTES = 32;
/** How stale `last_seen_at` may grow before a request refreshes it. */
const TOUCH_AFTER = Duration.toMillis(Duration.hours(1));

export interface SessionPolicy {
	/** Longest a session lasts from sign-in. Default 30 days. */
	readonly absolute?: Duration.Input;
	/** Longest a session may sit unused. Default 7 days. */
	readonly idle?: Duration.Input;
}

/** A Model whose rows are the users: `Auth.session` finds them by primary key. */
export interface UserModel extends ModelLike {
	find(key: never): Effect.Effect<Option.Option<unknown>, SqlError.SqlError, any>;
}

export interface SessionOptions<M extends UserModel> {
	/** The user Model. Sessions live in a table of its database. */
	readonly user: M;
	/**
	 * The sessions table: `id` (the token's hash), `user_id`, `expires_at` and
	 * `last_seen_at` (epoch ms). `space make:auth` writes its migration. Default `sessions`.
	 */
	readonly table?: string;
	/** Cookie name. Default `session`. */
	readonly cookie?: string;
	readonly policy?: SessionPolicy;
	/** Set `false` only for local development over plain http. Default `true`. */
	readonly secure?: boolean;
	/**
	 * API tokens: `Auth.token` issues them, and a request may carry one as
	 * `Authorization: Bearer <token>` instead of the cookie. `true` keeps them
	 * in `personal_access_tokens`: `id` (the token's hash), `user_id`, `name`,
	 * `abilities` (a JSON array), `expires_at` (epoch ms or null) and
	 * `last_used_at`. `space make:auth` writes its migration. Default: none.
	 */
	readonly tokens?: true | { readonly table: string };
}

export interface TokenOptions {
	/** What the token may do: `Auth.can(ability)` checks it. `"*"` is every ability. */
	readonly abilities: readonly (Ability | "*")[];
	/** What it is for, e.g. the device or integration. Default `"api"`. */
	readonly name?: string;
	/** How long it lasts. Default: until it is revoked. */
	readonly expiresIn?: Duration.Input;
}

/** One API token of a user, as `Auth.tokens` lists it. The token itself is not kept. */
export interface TokenInfo {
	/** The token's hash: what `Auth.revokeToken` takes. It can't be used to sign in. */
	readonly id: string;
	readonly name: string;
	readonly abilities: readonly string[];
	readonly expiresAt: Date | undefined;
	/** Kept to the hour. */
	readonly lastUsedAt: Date | undefined;
}

export interface LogoutAllOptions {
	/** Also revoke the user's API tokens. Default `false`. */
	readonly tokens?: boolean;
}

/** What `Auth` does; read it through `Auth.user`, `Auth.login` and the rest. */
export interface AuthService {
	/** The request's signed-in user, if any. Outside a request nobody is. */
	readonly current: Effect.Effect<Option.Option<unknown>>;
	/** A user's primary key, encoded: what counts a signed-in user's rate limits. */
	readonly keyOf: (user: unknown) => string;
	/** Signs `user` in: a new session, and its cookie on the response. */
	readonly login: (user: unknown) => Effect.Effect<void>;
	/** Ends the request's session and expires its cookie. */
	readonly logout: Effect.Effect<void>;
	/**
	 * Ends every session of `user`, on every device, e.g. after a password reset.
	 * With `tokens: true` their API tokens are revoked too, where the App has them.
	 */
	readonly logoutAll: (user: unknown, options?: LogoutAllOptions) => Effect.Effect<void>;
	/** Deletes the sessions past either timeout and the expired API tokens, e.g. daily from `schedule`. */
	readonly deleteExpiredSessions: Effect.Effect<void>;
	/**
	 * Whether the request may do `ability`: a token must list it (or `"*"`);
	 * a session may do everything. Nobody signed in may do nothing.
	 */
	readonly can: (ability: Ability) => Effect.Effect<boolean>;
	/**
	 * Issues an API token for `user`, given back once: only its hash is stored.
	 * A request signed in by a token can't issue one that may do more than it
	 * may: that is `Forbidden`.
	 */
	readonly token: (user: unknown, options: TokenOptions) => Effect.Effect<string, Forbidden>;
	/** Revokes every API token of `user`. */
	readonly revokeTokens: (user: unknown) => Effect.Effect<void>;
	/** The API tokens of `user`, expired ones too until they are swept. */
	readonly tokens: (user: unknown) => Effect.Effect<readonly TokenInfo[]>;
	/** Revokes the one token of `user` with this `id`; another user's is left alone. */
	readonly revokeToken: (user: unknown, id: string) => Effect.Effect<void>;
}

const millis = (input: Duration.Input | undefined, fallback: Duration.Duration) =>
	Duration.toMillis(input === undefined ? fallback : Duration.fromInputUnsafe(input));

/** SHA-256 of a token, base64url. `undefined` when the token isn't one of ours. */
const hashToken = (token: string): Effect.Effect<string | undefined> => {
	const bytes = fromBase64Url(token);
	if (!bytes || bytes.length !== TOKEN_BYTES) return Effect.succeed(undefined);
	return Effect.promise(() => crypto.subtle.digest("SHA-256", new Uint8Array(bytes))).pipe(
		Effect.map((digest) => toBase64Url(new Uint8Array(digest))),
	);
};

const request = Effect.serviceOption(HttpServerRequest.HttpServerRequest);

/** Changes the response of the request in context, once it is made. Outside a request, nothing. */
const onResponse = (
	change: (
		response: HttpServerResponse.HttpServerResponse,
	) => HttpServerResponse.HttpServerResponse,
) =>
	Effect.withFiber((fiber) =>
		Effect.sync(() =>
			HttpEffect.appendPreResponseHandlerUnsafe(fiber.context, (_, response) =>
				Effect.succeed(change(response)),
			),
		),
	);

/** The bearer token of an `Authorization` header, if it has one. */
const bearerOf = (found: HttpServerRequest.HttpServerRequest) =>
	/^Bearer\s+(\S+)$/i.exec(found.headers.authorization ?? "")?.[1];

/** Who a request is: nobody, a session's user, or a token's user with its abilities. */
interface Signed {
	readonly user: Option.Option<unknown>;
	/** `undefined` for a session, which may do everything. */
	readonly abilities?: ReadonlySet<string>;
	/** When a token runs out, in epoch ms; `undefined` for a session or a token that never does. */
	readonly expiresAt?: number;
}

const NOBODY: Signed = { user: Option.none() };

interface TokenRow {
	readonly user_id: unknown;
	readonly abilities: string;
	readonly expires_at: number | bigint | null;
	readonly last_used_at: number | bigint | null;
}

interface SessionRow {
	readonly user_id: unknown;
	readonly expires_at: number | bigint;
	readonly last_seen_at: number | bigint;
}

const makeSession = <M extends UserModel>(
	options: SessionOptions<M>,
): Effect.Effect<AuthService, never, DbService<M["db"]>> =>
	Effect.gen(function* () {
		const context = yield* Effect.context<DbService<M["db"]>>();
		const Users = options.user;
		const table = options.table ?? "sessions";
		const name = options.cookie ?? "session";
		const absolute = millis(options.policy?.absolute, Duration.days(30));
		const idle = millis(options.policy?.idle, Duration.days(7));
		const cookie = { path: "/", httpOnly: true, secure: options.secure ?? true, sameSite: "lax" };
		const keySchema = Users.fields[Users.primaryKey] as Schema.Codec<unknown, unknown>;
		const encodeKey = Schema.encodeSync(keySchema);
		const decodeKey = Schema.decodeUnknownSync(keySchema);
		const tokens =
			options.tokens === undefined
				? undefined
				: options.tokens === true
					? "personal_access_tokens"
					: options.tokens.table;
		// One lookup per request, however many `access` checks and handlers ask.
		const resolved = new WeakMap<object, Signed>();

		/** With the database the Layer was built with; a database failure is a defect. */
		const run = <A>(effect: Effect.Effect<A, SqlError.SqlError, any>) =>
			effect.pipe(Effect.provideContext(context), Effect.orDie) as Effect.Effect<A>;

		const tokenHashOf = (found: HttpServerRequest.HttpServerRequest) => {
			const token = found.cookies[name];
			return token ? hashToken(token) : Effect.succeed(undefined);
		};

		const lookup = (tokenHash: string) =>
			run(
				Effect.gen(function* () {
					const sql = yield* sqlFor(Users);
					const [session] =
						yield* sql<SessionRow>`SELECT user_id, expires_at, last_seen_at FROM ${sql(table)} WHERE id = ${tokenHash}`;
					if (!session) return Option.none();
					const now = yield* Clock.currentTimeMillis;
					const lastSeen = Number(session.last_seen_at);
					if (now >= Number(session.expires_at) || now - lastSeen >= idle) return Option.none();
					if (now - lastSeen >= TOUCH_AFTER)
						yield* sql`UPDATE ${sql(table)} SET last_seen_at = ${now} WHERE id = ${tokenHash}`;
					return yield* Users.find(decodeKey(session.user_id) as never);
				}),
			);

		const lookupToken = (table: string, tokenHash: string): Effect.Effect<Signed> =>
			run(
				Effect.gen(function* () {
					const sql = yield* sqlFor(Users);
					const [row] =
						yield* sql<TokenRow>`SELECT user_id, abilities, expires_at, last_used_at FROM ${sql(table)} WHERE id = ${tokenHash}`;
					if (!row) return NOBODY;
					const now = yield* Clock.currentTimeMillis;
					if (row.expires_at !== null && now >= Number(row.expires_at)) return NOBODY;
					if (row.last_used_at === null || now - Number(row.last_used_at) >= TOUCH_AFTER)
						yield* sql`UPDATE ${sql(table)} SET last_used_at = ${now} WHERE id = ${tokenHash}`;
					const user = yield* Users.find(decodeKey(row.user_id) as never);
					return {
						user,
						abilities: new Set(JSON.parse(row.abilities) as string[]),
						...(row.expires_at === null ? {} : { expiresAt: Number(row.expires_at) }),
					};
				}),
			);

		/** The cookie's session first, as the browser sends it; else a bearer token. */
		const signed = Effect.gen(function* () {
			const found = yield* request;
			if (Option.isNone(found)) return NOBODY;
			const cached = resolved.get(found.value);
			if (cached) return cached;
			const tokenHash = yield* tokenHashOf(found.value);
			let who: Signed = tokenHash ? { user: yield* lookup(tokenHash) } : NOBODY;
			const bearer = bearerOf(found.value);
			if (Option.isNone(who.user) && tokens !== undefined && bearer !== undefined) {
				const bearerHash = yield* hashToken(bearer);
				if (bearerHash) who = yield* lookupToken(tokens, bearerHash);
			}
			resolved.set(found.value, who);
			return who;
		});

		const current = Effect.map(signed, (who) => who.user);

		const can = (ability: Ability) =>
			Effect.map(
				signed,
				(who) =>
					Option.isSome(who.user) &&
					(who.abilities === undefined || who.abilities.has("*") || who.abilities.has(ability)),
			);

		const tokenTable = Effect.suspend(() =>
			tokens === undefined
				? Effect.die(
						new SpaceError({
							code: "AUTH_TOKENS",
							message: "API tokens are off",
							hint: "Pass tokens: true to Auth.session in the entry, and migrate the personal_access_tokens table space make:auth writes.",
						}),
					)
				: Effect.succeed(tokens),
		);

		const token = (user: unknown, tokenOptions: TokenOptions) =>
			Effect.gen(function* () {
				const table = yield* tokenTable;
				// A token can't mint a stronger one: "authenticated" alone lets any token in.
				const by = yield* signed;
				const mine = by.abilities;
				if (mine && !mine.has("*") && tokenOptions.abilities.some((ability) => !mine.has(ability)))
					return yield* new Forbidden({
						message: "This token can't issue a token that may do more than it may",
					});
				const plain = toBase64Url(randomBytes(TOKEN_BYTES));
				const tokenHash = (yield* hashToken(plain)) as string;
				const now = yield* Clock.currentTimeMillis;
				const asked =
					tokenOptions.expiresIn === undefined
						? undefined
						: now + millis(tokenOptions.expiresIn, Duration.zero);
				// Nor one that outlives it.
				const expiresAt =
					by.expiresAt === undefined || (asked !== undefined && asked < by.expiresAt)
						? asked
						: by.expiresAt;
				const row = {
					id: tokenHash,
					user_id: encodeKey((user as Record<string, unknown>)[Users.primaryKey]),
					name: tokenOptions.name ?? "api",
					abilities: JSON.stringify(tokenOptions.abilities),
					expires_at: expiresAt ?? null,
					last_used_at: null,
				};
				yield* run(
					Effect.flatMap(
						sqlFor(Users),
						(sql) => sql`INSERT INTO ${sql(table)} ${sql.insert(row as never)}`,
					),
				);
				return plain;
			});

		const revokeTokensIn = (table: string, user: unknown) =>
			Effect.gen(function* () {
				const userId = encodeKey((user as Record<string, unknown>)[Users.primaryKey]);
				yield* run(
					Effect.flatMap(
						sqlFor(Users),
						(sql) => sql`DELETE FROM ${sql(table)} WHERE user_id = ${userId as never}`,
					),
				);
				const found = yield* request;
				if (Option.isSome(found) && resolved.get(found.value)?.abilities)
					resolved.set(found.value, NOBODY);
			});

		const revokeTokens = (user: unknown) =>
			Effect.flatMap(tokenTable, (table) => revokeTokensIn(table, user));

		const date = (millis: number | bigint | null) =>
			millis === null ? undefined : new Date(Number(millis));

		const listTokens = (user: unknown) =>
			Effect.gen(function* () {
				const table = yield* tokenTable;
				const userId = encodeKey((user as Record<string, unknown>)[Users.primaryKey]);
				const rows = yield* run(
					Effect.flatMap(
						sqlFor(Users),
						(sql) =>
							sql<
								TokenRow & { readonly id: string; readonly name: string }
							>`SELECT id, name, abilities, expires_at, last_used_at FROM ${sql(table)} WHERE user_id = ${userId as never} ORDER BY name, id`,
					),
				);
				return rows.map((row): TokenInfo => ({
					id: row.id,
					name: row.name,
					abilities: JSON.parse(row.abilities) as string[],
					expiresAt: date(row.expires_at),
					lastUsedAt: date(row.last_used_at),
				}));
			});

		const revokeToken = (user: unknown, id: string) =>
			Effect.gen(function* () {
				const table = yield* tokenTable;
				const userId = encodeKey((user as Record<string, unknown>)[Users.primaryKey]);
				yield* run(
					Effect.flatMap(
						sqlFor(Users),
						(sql) =>
							sql`DELETE FROM ${sql(table)} WHERE id = ${id} AND user_id = ${userId as never}`,
					),
				);
				// The request's own token, if that was it, is nobody for the rest of the request.
				const found = yield* request;
				if (Option.isNone(found) || !resolved.get(found.value)?.abilities) return;
				const bearer = bearerOf(found.value);
				if (bearer !== undefined && (yield* hashToken(bearer)) === id)
					resolved.set(found.value, NOBODY);
			});

		/** Deletes the request's session row, if it has one. */
		const forget = (found: HttpServerRequest.HttpServerRequest) =>
			Effect.gen(function* () {
				const tokenHash = yield* tokenHashOf(found);
				if (!tokenHash) return;
				yield* run(
					Effect.flatMap(
						sqlFor(Users),
						(sql) => sql`DELETE FROM ${sql(table)} WHERE id = ${tokenHash}`,
					),
				);
			});

		const login = (user: unknown) =>
			Effect.gen(function* () {
				const found = yield* request;
				// A fresh token on every sign-in, so a session planted before it is worthless.
				if (Option.isSome(found)) yield* forget(found.value);
				const token = toBase64Url(randomBytes(TOKEN_BYTES));
				const tokenHash = (yield* hashToken(token)) as string;
				const now = yield* Clock.currentTimeMillis;
				const userId = encodeKey((user as Record<string, unknown>)[Users.primaryKey]);
				yield* run(
					Effect.flatMap(
						sqlFor(Users),
						(sql) =>
							sql`INSERT INTO ${sql(table)} ${sql.insert({ id: tokenHash, user_id: userId, expires_at: now + absolute, last_seen_at: now } as never)}`,
					),
				);
				if (Option.isSome(found)) resolved.set(found.value, { user: Option.some(user) });
				yield* onResponse((response) =>
					HttpServerResponse.setCookieUnsafe(response, name, token, {
						...cookie,
						maxAge: Duration.millis(absolute),
					} as never),
				);
			});

		const logout = Effect.gen(function* () {
			const found = yield* request;
			if (Option.isNone(found)) return;
			yield* forget(found.value);
			resolved.set(found.value, NOBODY);
			yield* onResponse((response) =>
				HttpServerResponse.expireCookieUnsafe(response, name, cookie as never),
			);
		});

		const logoutAll = (user: unknown, logoutOptions: LogoutAllOptions = {}) =>
			Effect.gen(function* () {
				const userId = encodeKey((user as Record<string, unknown>)[Users.primaryKey]);
				if (logoutOptions.tokens && tokens !== undefined) yield* revokeTokensIn(tokens, user);
				yield* run(
					Effect.flatMap(
						sqlFor(Users),
						(sql) => sql`DELETE FROM ${sql(table)} WHERE user_id = ${userId as never}`,
					),
				);
				const found = yield* request;
				if (Option.isNone(found)) return;
				// Only when the request's own session was one of them: an admin signing someone else out stays in.
				const tokenHash = yield* tokenHashOf(found.value);
				if (!tokenHash || Option.isSome(yield* lookup(tokenHash))) return;
				resolved.set(found.value, NOBODY);
				yield* onResponse((response) =>
					HttpServerResponse.expireCookieUnsafe(response, name, cookie as never),
				);
			});

		const deleteExpiredSessions = Effect.gen(function* () {
			const now = yield* Clock.currentTimeMillis;
			yield* run(
				Effect.gen(function* () {
					const sql = yield* sqlFor(Users);
					yield* sql`DELETE FROM ${sql(table)} WHERE expires_at <= ${now} OR last_seen_at <= ${now - idle}`;
					if (tokens !== undefined)
						yield* sql`DELETE FROM ${sql(tokens)} WHERE expires_at <= ${now}`;
				}),
			);
		});

		return {
			current,
			keyOf: (user) => {
				const key = encodeKey((user as Record<string, unknown>)[Users.primaryKey]);
				return typeof key === "string" ? key : JSON.stringify(key);
			},
			login,
			logout,
			logoutAll,
			deleteExpiredSessions,
			can,
			token,
			revokeTokens,
			tokens: listTokens,
			revokeToken,
		};
	});

/**
 * Who is signed in. A Capability: provide it once in the entry's `services`,
 * and `access` on Pages, Queries, Commands and Endpoints sees the user.
 * Without it nobody is signed in, so `"authenticated"` refuses everyone.
 *
 * ```ts
 * // app/entry.ts
 * services: [platform(manifest), resources(manifest), Auth.session({ user: User })],
 * // in a handler
 * const user = yield* Auth.user;
 * ```
 */
export class Auth extends Context.Service<Auth, AuthService>()("spacefn/Auth") {
	/**
	 * Cookie sessions for the users of a Model. Tokens are 256 random bits;
	 * only their SHA-256 is stored, so a leaked table signs nobody in. The
	 * cookie is HttpOnly, Secure and SameSite=Lax.
	 */
	static session = <M extends UserModel>(
		options: SessionOptions<M>,
	): Layer.Layer<Auth, never, DbService<M["db"]>> => Layer.effect(Auth, makeSession(options));

	/** The signed-in user, or `Unauthorized`. */
	static user: Effect.Effect<User, Unauthorized, Auth> = Auth.use((auth) =>
		Effect.flatMap(auth.current, (found) =>
			Option.isSome(found)
				? Effect.succeed(found.value as User)
				: Effect.fail(new Unauthorized({ message: "Sign in first" })),
		),
	);

	/** The signed-in user, if any. */
	static userOption: Effect.Effect<Option.Option<User>, never, Auth> = Auth.use(
		(auth) => auth.current as Effect.Effect<Option.Option<User>>,
	);

	/** Signs `user` in for the rest of this request and, by cookie, the next ones. */
	static login = (user: User): Effect.Effect<void, never, Auth> =>
		Auth.use((auth) => auth.login(user));

	/** Signs the request's user out. */
	static logout: Effect.Effect<void, never, Auth> = Auth.use((auth) => auth.logout);

	/**
	 * Signs `user` out everywhere: every session of theirs ends. After a
	 * password reset pass `{ tokens: true }`, so their API tokens end too.
	 */
	static logoutAll = (user: User, options?: LogoutAllOptions): Effect.Effect<void, never, Auth> =>
		Auth.use((auth) => auth.logoutAll(user, options));

	/**
	 * Issues an API token for `user`, which a client sends as
	 * `Authorization: Bearer <token>`. Give it to them now: only its hash is kept.
	 * Called in a request that a token signed in, it fails with `Forbidden` (a
	 * 403) for abilities that token lacks, and the new token expires no later
	 * than that one.
	 *
	 * ```ts
	 * const token = yield* Auth.token({ user, abilities: ["orders:read"], name: "CI" });
	 * ```
	 */
	static token = (
		options: TokenOptions & { readonly user: User },
	): Effect.Effect<string, Forbidden, Auth> =>
		Auth.use((auth) => auth.token(options.user, options));

	/** Revokes every API token of `user`. */
	static revokeTokens = (user: User): Effect.Effect<void, never, Auth> =>
		Auth.use((auth) => auth.revokeTokens(user));

	/**
	 * The API tokens of `user`, for a page where they manage them: each one's
	 * `id`, `name`, `abilities`, `expiresAt` and `lastUsedAt`. The `id` is the
	 * token's hash, which signs nobody in, so it can be shown.
	 */
	static tokens = (user: User): Effect.Effect<readonly TokenInfo[], never, Auth> =>
		Auth.use((auth) => auth.tokens(user));

	/** Revokes one API token of `user`, by the `id` `Auth.tokens` lists. */
	static revokeToken = (user: User, id: string): Effect.Effect<void, never, Auth> =>
		Auth.use((auth) => auth.revokeToken(user, id));

	/**
	 * `access` for a signed-in user whose request may do `ability`: an API
	 * token that lists it, or a session, which may do everything. Nobody signed
	 * in is a 401; a token without the ability is a 403.
	 *
	 * ```ts
	 * export default Endpoint.get({ access: Auth.can("orders:read") }).handle(...)
	 * ```
	 */
	static can = (ability: Ability): { readonly authenticated: Check<User, unknown> } => ({
		authenticated: () =>
			Effect.flatMap(Effect.serviceOption(Auth), (auth) =>
				Option.isSome(auth) ? auth.value.can(ability) : Effect.succeed(false),
			),
	});

	/** Deletes expired sessions and API tokens: `Schedule.dailyAt("03:00").run(Auth.deleteExpiredSessions)`. */
	static deleteExpiredSessions: Effect.Effect<void, never, Auth> = Auth.use(
		(auth) => auth.deleteExpiredSessions,
	);
}
