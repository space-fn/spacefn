/**
 * The `Auth` Capability: who is signed in, from a session cookie and the
 * user Model. The entry provides it with `Auth.session({ user: User })`;
 * handlers read the user with `yield* Auth.user`.
 */
import { Clock, Context, Duration, Effect, Layer, Option, Schema } from "effect";
import { HttpEffect, HttpServerRequest, HttpServerResponse } from "effect/http";
import type { SqlError } from "effect/sql";

import type { DbService } from "../db/model/model.ts";
import { sqlFor } from "../db/model/query.ts";
import type { ModelLike } from "../db/model/relation.ts";
import { Unauthorized } from "../errors.ts";
import type { User } from "../ui/access.ts";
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
}

/** What `Auth` does; read it through `Auth.user`, `Auth.login` and the rest. */
export interface AuthService {
	/** The request's signed-in user, if any. Outside a request nobody is. */
	readonly current: Effect.Effect<Option.Option<unknown>>;
	/** Signs `user` in: a new session, and its cookie on the response. */
	readonly login: (user: unknown) => Effect.Effect<void>;
	/** Ends the request's session and expires its cookie. */
	readonly logout: Effect.Effect<void>;
	/** Ends every session of `user`, on every device, e.g. after a password reset. */
	readonly logoutAll: (user: unknown) => Effect.Effect<void>;
	/** Deletes the sessions past either timeout, e.g. daily from `schedule`. */
	readonly deleteExpiredSessions: Effect.Effect<void>;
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
		// One lookup per request, however many `access` checks and handlers ask.
		const resolved = new WeakMap<object, Option.Option<unknown>>();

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

		const current = Effect.gen(function* () {
			const found = yield* request;
			if (Option.isNone(found)) return Option.none();
			const cached = resolved.get(found.value);
			if (cached) return cached;
			const tokenHash = yield* tokenHashOf(found.value);
			const user = tokenHash ? yield* lookup(tokenHash) : Option.none();
			resolved.set(found.value, user);
			return user;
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
				if (Option.isSome(found)) resolved.set(found.value, Option.some(user));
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
			resolved.set(found.value, Option.none());
			yield* onResponse((response) =>
				HttpServerResponse.expireCookieUnsafe(response, name, cookie as never),
			);
		});

		const logoutAll = (user: unknown) =>
			Effect.gen(function* () {
				const userId = encodeKey((user as Record<string, unknown>)[Users.primaryKey]);
				yield* run(
					Effect.flatMap(
						sqlFor(Users),
						(sql) => sql`DELETE FROM ${sql(table)} WHERE user_id = ${userId as never}`,
					),
				);
				const found = yield* request;
				if (Option.isSome(found)) resolved.set(found.value, Option.none());
			});

		const deleteExpiredSessions = Effect.gen(function* () {
			const now = yield* Clock.currentTimeMillis;
			yield* run(
				Effect.flatMap(
					sqlFor(Users),
					(sql) =>
						sql`DELETE FROM ${sql(table)} WHERE expires_at <= ${now} OR last_seen_at <= ${now - idle}`,
				),
			);
		});

		return { current, login, logout, logoutAll, deleteExpiredSessions };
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

	/** Signs `user` out everywhere: every session of theirs ends. */
	static logoutAll = (user: User): Effect.Effect<void, never, Auth> =>
		Auth.use((auth) => auth.logoutAll(user));

	/** Deletes expired sessions: `Schedule.dailyAt("03:00").run(Auth.deleteExpiredSessions)`. */
	static deleteExpiredSessions: Effect.Effect<void, never, Auth> = Auth.use(
		(auth) => auth.deleteExpiredSessions,
	);
}
