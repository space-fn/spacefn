import { Effect, Layer } from "effect";
import * as Redis from "effect/persistence/Redis";
import { Lock, LockError } from "spacefn";

import { RedisPrefix } from "./redis-prefix.ts";

/** Deletes the key only while `token` holds it, so a holder whose time passed can't free the next one's Lock. */
const release = Redis.script((key: string, token: string) => [key, token], {
	lua: `if redis.call("GET", KEYS[1]) == ARGV[1] then return redis.call("DEL", KEYS[1]) end return 0`,
	numberOfKeys: 1,
});

/** Locks on Redis: `SET NX PX` takes a free key, and the key's expiry frees it when its holder's time passes. */
export const lockLayer: Layer.Layer<Lock, never, Redis.Redis> = Layer.effect(
	Lock,
	Effect.gen(function* () {
		const redis = yield* Redis.Redis;
		const prefix = yield* RedisPrefix;
		const key = (name: string) => `${prefix}lock:${name}`;
		const releaseKey = redis.eval(release);
		const fail = (name: string) => (error: Redis.RedisError) =>
			new LockError({ key: name, cause: error.cause });
		return {
			acquire: (name, token, ttlMillis) =>
				redis
					.send<string | null>(
						"SET",
						key(name),
						token,
						"NX",
						"PX",
						String(Math.max(1, Math.ceil(ttlMillis))),
					)
					.pipe(
						Effect.map((reply) => reply === "OK"),
						Effect.mapError(fail(name)),
					),
			release: (name, token) =>
				releaseKey(key(name), token).pipe(Effect.asVoid, Effect.mapError(fail(name))),
		};
	}),
);
