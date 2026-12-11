import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Context, Effect, Layer } from "effect";

import { QueueStore } from "../../src/bun/queue-store.ts";
import { redisClient } from "../../src/bun/redis.ts";

export const dir = await mkdtemp(join(tmpdir(), "spacefn-bun-"));
process.on("exit", () => void rm(dir, { recursive: true, force: true }));

// A real server, when one is given: SPACE_TEST_REDIS_URL=redis://localhost:6379.
export const redisUrl = process.env.SPACE_TEST_REDIS_URL;

/** The queues' store as a process opens it: in memory, and on Redis when there is one. */
export const queueStores: ReadonlyArray<
	readonly [name: string, open: () => Layer.Layer<QueueStore, unknown>]
> = [
	["memory", () => QueueStore.memory],
	...(redisUrl
		? [["redis", () => Layer.provide(QueueStore.redis, redisClient(redisUrl))] as const]
		: []),
];

/** A queue name no other run uses, since a Redis server outlives the tests. */
export const freshQueue = (name: string) => `${name}-${crypto.randomUUID().slice(0, 8)}`;

/** A service of `layer`, kept alive (pollers and all) until the test's scope closes. */
export const build = <I, S>(tag: Context.Key<I, S>, layer: Layer.Layer<I, unknown>) =>
	Layer.build(layer).pipe(Effect.map(Context.get(tag)));
