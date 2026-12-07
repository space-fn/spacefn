import { Clock, Context, Duration, Effect, Layer, Option, Schema } from "effect";
import { HttpServerRequest } from "effect/http";

import { TooManyRequests } from "../errors.ts";

export class RateLimiterError extends Schema.TaggedError<RateLimiterError>()("RateLimiterError", {
	key: Schema.String,
	cause: Schema.optional(Schema.Defect()),
}) {}

export interface RateHit {
	/** Hits in the current window, this one included. */
	readonly count: number;
	/** Epoch ms when the window ends. */
	readonly resetAt: number;
}

export interface RateLimiterShape {
	/** Counts one hit for `key` in a fixed window of `windowMillis`. */
	readonly hit: (key: string, windowMillis: number) => Effect.Effect<RateHit, RateLimiterError>;
}

/** In-process counters on the Effect Clock. Ended windows are swept at most once a minute. */
const memoryLimiter = (): RateLimiterShape => {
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
 * consistent, so it can't be used), the state database on Bun, memory in tests.
 */
export class RateLimiter extends Context.Service<RateLimiter, RateLimiterShape>()(
	"spacefn/RateLimiter",
) {
	static readonly hit = (
		key: string,
		windowMillis: number,
	): Effect.Effect<RateHit, RateLimiterError, RateLimiter> =>
		RateLimiter.use((limiter) =>
			Effect.flatMap(checkedWindow(windowMillis), (window) => limiter.hit(key, window)),
		);

	/** In-process counters on the Effect Clock. Ended windows are swept at most once a minute. */
	static readonly memory: Layer.Layer<RateLimiter> = Layer.sync(RateLimiter, memoryLimiter);
}

export interface RateLimitOptions {
	/** Hits allowed per window. */
	readonly limit: number;
	readonly window: Duration.Input;
}

/**
 * Counts a hit for `key` and fails with `TooManyRequests` (429 with
 * `Retry-After`) once it passes `limit` in the window. Key it by what you are
 * protecting, e.g. `sign-in:${email}` and `sign-in:${yield* clientNetwork}`.
 */
export const rateLimit = (
	key: string,
	options: RateLimitOptions,
): Effect.Effect<void, TooManyRequests | RateLimiterError, RateLimiter> =>
	Effect.gen(function* () {
		const limiter = yield* RateLimiter;
		const windowMillis = yield* checkedWindow(
			Duration.toMillis(Duration.fromInputUnsafe(options.window)),
		);
		const hit = yield* limiter.hit(key, windowMillis);
		if (hit.count <= options.limit) return;
		const now = yield* Clock.currentTimeMillis;
		return yield* new TooManyRequests({
			retryAfterSeconds: Math.max(1, Math.ceil((hit.resetAt - now) / 1000)),
		});
	});

/**
 * The client's address, as the Platform's server saw it: the socket's on
 * Node and Bun, `cf-connecting-ip` on Cloudflare, the source IP on Lambda.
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
 * past `options`. For routes that work with or without a RateLimiter: without
 * one, or when it fails, this process counts on its own, so the limit still
 * holds per instance instead of not at all.
 */
let local: RateLimiterShape | undefined;

export const addressOverLimit = (
	action: string,
	options: RateLimitOptions,
): Effect.Effect<boolean, never, HttpServerRequest.HttpServerRequest> =>
	Effect.gen(function* () {
		const limiter = yield* Effect.serviceOption(RateLimiter);
		const key = `${action}:${yield* clientNetwork}`;
		const overWith = (shape: RateLimiterShape) =>
			rateLimit(key, options).pipe(
				Effect.provideService(RateLimiter, shape),
				Effect.as(false),
				Effect.catchTag("TooManyRequests", () => Effect.succeed(true)),
			);
		const overHere = Effect.suspend(() => overWith((local ??= memoryLimiter()))).pipe(
			Effect.catchTag("RateLimiterError", () => Effect.succeed(false)),
		);
		return yield* Option.isNone(limiter)
			? overHere
			: overWith(limiter.value).pipe(Effect.catchTag("RateLimiterError", () => overHere));
	});
