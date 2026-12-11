import { Clock, Effect, Layer } from "effect";
import * as Redis from "effect/persistence/Redis";
import { RateLimitStoreError } from "spacefn";
import { RateLimitStore } from "spacefn/internal/runtime";

import { RedisPrefix } from "./redis-prefix.ts";

/** Counts a hit, opening the window on the first, and returns the count and the window's milliseconds left. */
const hit = Redis.script((key: string, windowMillis: number) => [key, windowMillis], {
	lua: `local count = redis.call("INCR", KEYS[1])
local ttl = redis.call("PTTL", KEYS[1])
if ttl < 0 then
	redis.call("PEXPIRE", KEYS[1], ARGV[1])
	ttl = tonumber(ARGV[1])
end
return { count, ttl }`,
	numberOfKeys: 1,
}).withReturnType<readonly [count: number, ttl: number]>();

/** Fixed windows on Redis: a counter whose expiry is the window's end, shared by every process and replica. */
export const rateLimitStoreLayer: Layer.Layer<RateLimitStore, never, Redis.Redis> = Layer.effect(
	RateLimitStore,
	Effect.gen(function* () {
		const redis = yield* Redis.Redis;
		const prefix = yield* RedisPrefix;
		const count = redis.eval(hit);
		return {
			hit: (key, windowMillis) =>
				Effect.gen(function* () {
					const [hits, ttl] = yield* count(
						`${prefix}rate:${key}`,
						Math.max(1, Math.ceil(windowMillis)),
					);
					const now = yield* Clock.currentTimeMillis;
					return { count: Number(hits), resetAt: now + Number(ttl) };
				}).pipe(Effect.mapError((error) => new RateLimitStoreError({ key, cause: error.cause }))),
		};
	}),
);
