import * as BunRedis from "@effect/platform-bun/BunRedis";
import { Config, Effect, Layer, Option } from "effect";
import * as Redis from "effect/persistence/Redis";
import { Lock } from "spacefn";
import { BusService as Bus, KvService as Kv, RateLimitStore } from "spacefn/internal/runtime";

import { busLayer } from "./bus.ts";
import { kvLayer } from "./kv.ts";
import { lockLayer } from "./lock.ts";
import { QueueStore } from "./queue-store.ts";
import { rateLimitStoreLayer } from "./rate-limiter.ts";
import { RedisPrefix } from "./redis-prefix.ts";

/**
 * The Redis client at `url`: Bun's own `RedisClient` under Bun (its Native
 * client is `BunRedis`), node-redis under node (install `redis`).
 */
export const redisClient = (url: string): Layer.Layer<Redis.Redis, Redis.RedisError> =>
	typeof Bun !== "undefined"
		? BunRedis.layer({ url })
		: Layer.unwrap(
				Effect.promise(() => import("@effect/platform-node/NodeRedis")).pipe(
					Effect.map((NodeRedis) => NodeRedis.layer({ url })),
				),
			);

/** Kv, Lock, RateLimitStore, Bus and the queues' store on Redis, shared by every process and replica. */
export const redisCapabilities: Layer.Layer<
	Kv | Lock | RateLimitStore | Bus | QueueStore,
	never,
	Redis.Redis
> = Layer.mergeAll(kvLayer, lockLayer, rateLimitStoreLayer, busLayer, QueueStore.redis);

/**
 * Kv, Lock, RateLimitStore, Bus and the queues on the Redis at `REDIS_URL` (Laravel Cloud's
 * Valkey), with `Redis` itself as their Native client and each key under
 * `REDIS_PREFIX` (`space:`). Without it they live in memory, which holds for
 * `space dev`'s single process only.
 */
export const stateLayer: Layer.Layer<
	Kv | Lock | RateLimitStore | Bus | QueueStore,
	Config.ConfigError | Redis.RedisError
> = Layer.unwrap(
	Effect.map(
		Config.all([
			Config.option(Config.String("REDIS_URL")),
			Config.String("REDIS_PREFIX").pipe(Config.withDefault("space:")),
		]),
		([url, prefix]) =>
			Option.match(url, {
				onNone: () =>
					Layer.mergeAll(
						Kv.memory,
						Lock.memory,
						RateLimitStore.memory,
						Bus.memory,
						QueueStore.memory,
					),
				onSome: (url) =>
					Layer.provideMerge(redisCapabilities, redisClient(url)).pipe(
						Layer.provide(Layer.succeed(RedisPrefix, prefix)),
					),
			}),
	),
);
