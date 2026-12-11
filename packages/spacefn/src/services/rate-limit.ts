import { Clock, Context, Duration, Effect, Layer, Option, Schema } from "effect";
import { HttpRouter, HttpServerRequest } from "effect/http";

import { Auth } from "../auth/auth.ts";
import type { DurationInput } from "../duration.ts";
import { TooManyRequests } from "../http/errors.ts";
import { middleware, type Middleware } from "../http/middleware.ts";

export class RateLimitStoreError extends Schema.TaggedError<RateLimitStoreError>()(
	"RateLimitStoreError",
	{
		key: Schema.String,
		cause: Schema.optional(Schema.Defect()),
	},
) {}

export interface RateHit {
	/** Hits in the current window, this one included. */
	readonly count: number;
	/** Epoch ms when the window ends. */
	readonly resetAt: number;
}

export interface RateLimitStoreShape {
	/** Counts one hit for `key` in a fixed window of `windowMillis`. */
	readonly hit: (key: string, windowMillis: number) => Effect.Effect<RateHit, RateLimitStoreError>;
}

/** In-process counters on the Effect Clock. Ended windows are swept at most once a minute. */
const memoryLimiter = (): RateLimitStoreShape => {
	const windows = new Map<string, RateHit>();
	let lastSweep = Number.NEGATIVE_INFINITY;
	return {
		hit: (key, windowMillis) =>
			Effect.map(Clock.currentTimeMillis, (now) => {
				if (now - lastSweep >= 60_000) {
					for (const [name, window] of windows) if (now >= window.resetAt) windows.delete(name);
					lastSweep = now;
				}
				const current = windows.get(key);
				const next =
					current && now < current.resetAt
						? { count: current.count + 1, resetAt: current.resetAt }
						: { count: 1, resetAt: now + windowMillis };
				windows.set(key, next);
				return next;
			}),
	};
};

/**
 * A window in milliseconds, or a defect for one that isn't finite and above
 * zero: such a window never limits on some Platforms and fails on others.
 */
const checkedWindow = (windowMillis: number): Effect.Effect<number> =>
	Number.isFinite(windowMillis) && windowMillis > 0
		? Effect.succeed(windowMillis)
		: Effect.die(
				new Error(`A rate limit window has to be above zero and finite, got ${windowMillis} ms`),
			);

/**
 * Fixed-window counters. Counts must agree across every request, so it needs
 * one source of truth: a Durable Object on Cloudflare (KV is eventually
 * consistent, so it can't be used), Redis on Bun, memory in tests.
 */
export class RateLimitStore extends Context.Service<RateLimitStore, RateLimitStoreShape>()(
	"spacefn/RateLimitStore",
) {
	static readonly hit = (
		key: string,
		windowMillis: number,
	): Effect.Effect<RateHit, RateLimitStoreError, RateLimitStore> =>
		RateLimitStore.use((limiter) =>
			Effect.flatMap(checkedWindow(windowMillis), (window) => limiter.hit(key, window)),
		);

	/** In-process counters on the Effect Clock. Ended windows are swept at most once a minute. */
	static readonly memory: Layer.Layer<RateLimitStore> = Layer.sync(RateLimitStore, memoryLimiter);
}

export interface RateLimitOptions<K extends Schema.Top | undefined = undefined> {
	/**
	 * The Schema of the key, for one count per value: an email, say. Without
	 * it, the count is per client: the signed-in user's id, else
	 * {@link clientNetwork}, plus the route's path.
	 */
	readonly key?: K;
	/** Hits allowed per window. */
	readonly limit: number;
	readonly window: DurationInput;
}

/** The arguments that name one count of a declaration: its key, or none for the client's. */
type KeyArgs<K> = K extends Schema.Top ? [key: K["Type"]] : [];

/** What `hit` needs: a declaration without a key counts the request's client. */
type HitContext<K> = K extends Schema.Top
	? RateLimitStore
	: RateLimitStore | HttpServerRequest.HttpServerRequest;

/** A rate limit declared with `RateLimit.make`. */
export interface RateLimitDeclaration<Name extends string, K extends Schema.Top | undefined> {
	readonly name: Name;
	readonly limit: number;
	readonly window: Duration.Duration;
	/**
	 * Counts a hit and fails with `TooManyRequests` (429 with `Retry-After`)
	 * once the count passes `limit` in the window.
	 */
	readonly hit: (
		...key: KeyArgs<K>
	) => Effect.Effect<void, TooManyRequests | RateLimitStoreError, HitContext<K>>;
}

/** Counts a hit for `key` on `limiter`, failing past `limit`. */
const count = (
	limiter: RateLimitStoreShape,
	key: string,
	limit: number,
	windowMillis: number,
): Effect.Effect<void, TooManyRequests | RateLimitStoreError> =>
	Effect.gen(function* () {
		const hit = yield* limiter.hit(key, yield* checkedWindow(windowMillis));
		if (hit.count <= limit) return;
		const now = yield* Clock.currentTimeMillis;
		return yield* new TooManyRequests({
			retryAfterSeconds: Math.max(1, Math.ceil((hit.resetAt - now) / 1000)),
		});
	});

/**
 * Who a request counts as: `user:<id>` when signed in, else
 * `network:<clientNetwork>`, then the matched route's path (the URL's path
 * outside a route, in the root `_middleware.ts`), so each route counts apart.
 */
const clientKey: Effect.Effect<string, never, HttpServerRequest.HttpServerRequest> = Effect.gen(
	function* () {
		const request = yield* HttpServerRequest.HttpServerRequest;
		const auth = yield* Effect.serviceOption(Auth);
		const user = Option.isSome(auth) ? yield* auth.value.current : Option.none();
		const who =
			Option.isSome(user) && Option.isSome(auth)
				? `user:${auth.value.keyOf(user.value)}`
				: `network:${yield* clientNetwork}`;
		const route = yield* Effect.serviceOption(HttpRouter.RouteContext);
		const path = Option.isSome(route) ? route.value.route.path : request.url.split("?")[0];
		return `${who}:${path}`;
	},
);

/**
 * Hits allowed per window, declared once by name and used through the value
 * this returns (ADR 0008). Counts are on the Platform's rate limiter.
 *
 * ```ts
 * export const SignIn = RateLimit.make("sign-in", {
 * 	key: Schema.Struct({ email: Schema.String, network: Schema.String }),
 * 	limit: 5,
 * 	window: "15 minutes",
 * });
 * yield* SignIn.hit({ email, network: yield* Input.clientNetwork });
 *
 * // app/routes/api/_middleware.ts
 * export const Api = RateLimit.make("api", { limit: 60, window: "1 minute" });
 * export default RateLimit.guard(Api);
 * ```
 */
export const RateLimit = {
	make: <const Name extends string, K extends Schema.Top | undefined = undefined>(
		name: Name,
		options: RateLimitOptions<K>,
	): RateLimitDeclaration<Name, K> => {
		const window = Duration.fromInputUnsafe(options.window);
		const windowMillis = Duration.toMillis(window);
		const schema = options.key;
		const encode = schema
			? Schema.encodeSync(Schema.toCodecJson(schema) as unknown as Schema.Codec<unknown, unknown>)
			: undefined;
		const keyOf = (args: readonly unknown[]) => {
			if (!encode) return Effect.map(clientKey, (client) => `rate:${name}:${client}`);
			const encoded = encode(args[0]);
			return Effect.succeed(
				`rate:${name}:${typeof encoded === "string" ? encoded : JSON.stringify(encoded)}`,
			);
		};
		return {
			name,
			limit: options.limit,
			window,
			hit: (...args) =>
				Effect.gen(function* () {
					const limiter = yield* RateLimitStore;
					return yield* count(limiter, yield* keyOf(args), options.limit, windowMillis);
				}) as never,
		};
	},
	/**
	 * Middleware for a `_middleware.ts` that counts each request against `limit`
	 * by the client: the signed-in user's id, else {@link clientNetwork}, plus
	 * the route's path. Past it, requests get a 429 with `Retry-After`.
	 */
	guard: (limit: RateLimitDeclaration<string, undefined>): Middleware =>
		middleware((next) =>
			Effect.andThen(limit.hit().pipe(Effect.catchTag("RateLimitStoreError", Effect.die)), next),
		),
};

/**
 * The client's address, as the Platform's server saw it: the socket's on
 * Bun, `cf-connecting-ip` on Cloudflare.
 * Request headers are never read, so a client can't pick its own address,
 * unless the entry's `trustProxy` says how many of your own proxies are in
 * front: then it is the address they pass on in `X-Forwarded-For`.
 */
export const clientAddress: Effect.Effect<string, never, HttpServerRequest.HttpServerRequest> =
	Effect.map(HttpServerRequest.HttpServerRequest, (request) =>
		Option.getOrElse(request.remoteAddress, () => "unknown"),
	);

/**
 * What to count an address by. An IPv4 address is itself. One IPv6 connection
 * has a whole /64 of addresses to send from, so those count as their /64
 * (`2001:db8:1:2::/64`), and an IPv4 address written as IPv6 as the IPv4 one.
 */
export const networkOf = (address: string): string => {
	const bare = address.replace(/^\[|\]$/g, "").split("%")[0]!;
	if (!bare.includes(":")) return address;
	const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(bare);
	if (mapped) return mapped[1]!;
	const [head = "", tail] = bare.split("::");
	const left = head === "" ? [] : head.split(":");
	const right = tail === undefined || tail === "" ? [] : tail.split(":");
	const groups =
		tail === undefined
			? left
			: [
					...left,
					...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"),
					...right,
				];
	const prefix = groups.slice(0, 4);
	if (prefix.length < 4 || prefix.some((group) => !/^[0-9a-f]{1,4}$/i.test(group))) return address;
	return `${prefix.map((group) => Number.parseInt(group, 16).toString(16)).join(":")}::/64`;
};

/**
 * The client's address as a rate limit key: {@link clientAddress}, with an
 * IPv6 address as its /64. Count by this, and log `clientAddress`.
 *
 * A request whose address the server doesn't know counts as `"unknown"`, one
 * key for all of them.
 */
export const clientNetwork: Effect.Effect<string, never, HttpServerRequest.HttpServerRequest> =
	Effect.map(clientAddress, networkOf);

/**
 * Counts a hit for `action` from the client's address and says whether it is
 * past `options`. For routes that work with or without a RateLimitStore: without
 * one, or when it fails, this process counts on its own, so the limit still
 * holds per instance instead of not at all.
 */
let local: RateLimitStoreShape | undefined;

export const addressOverLimit = (
	action: string,
	options: { readonly limit: number; readonly window: DurationInput },
): Effect.Effect<boolean, never, HttpServerRequest.HttpServerRequest> =>
	Effect.gen(function* () {
		const limiter = yield* Effect.serviceOption(RateLimitStore);
		const key = `${action}:${yield* clientNetwork}`;
		const windowMillis = Duration.toMillis(Duration.fromInputUnsafe(options.window));
		const overWith = (shape: RateLimitStoreShape) =>
			count(shape, key, options.limit, windowMillis).pipe(
				Effect.as(false),
				Effect.catchTag("TooManyRequests", () => Effect.succeed(true)),
			);
		const overHere = Effect.suspend(() => overWith((local ??= memoryLimiter()))).pipe(
			Effect.catchTag("RateLimitStoreError", () => Effect.succeed(false)),
		);
		return yield* Option.isNone(limiter)
			? overHere
			: overWith(limiter.value).pipe(Effect.catchTag("RateLimitStoreError", () => overHere));
	});
