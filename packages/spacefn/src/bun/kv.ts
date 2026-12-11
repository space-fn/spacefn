import { Effect, Layer, Option } from "effect";
import * as Redis from "effect/persistence/Redis";
import { KvError } from "spacefn";
import { KvService } from "spacefn/internal/runtime";

import { RedisPrefix } from "./redis-prefix.ts";

/** Kv on Redis: a TTL is the key's own expiry, so Redis drops expired keys itself. */
export const kvLayer: Layer.Layer<KvService, never, Redis.Redis> = Layer.effect(
	KvService,
	Effect.gen(function* () {
		const redis = yield* Redis.Redis;
		const prefix = yield* RedisPrefix;
		const key = (name: string) => `${prefix}kv:${name}`;
		const fail = (operation: "get" | "set" | "delete", name: string) => (error: Redis.RedisError) =>
			new KvError({ operation, key: name, cause: error.cause });
		return {
			get: (name) =>
				redis
					.send<string | null>("GET", key(name))
					.pipe(Effect.map(Option.fromNullishOr), Effect.mapError(fail("get", name))),
			set: (name, value, options) =>
				Effect.flatMap(KvService.ttlMillis(name, options), (ttl) =>
					redis
						.send(
							"SET",
							key(name),
							value,
							...(ttl === undefined ? [] : ["PX", String(Math.ceil(ttl))]),
						)
						.pipe(Effect.asVoid, Effect.mapError(fail("set", name))),
				),
			delete: (name) =>
				redis.send("DEL", key(name)).pipe(Effect.asVoid, Effect.mapError(fail("delete", name))),
		};
	}),
);
