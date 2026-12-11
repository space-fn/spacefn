import { describe, expect, it } from "@effect/vitest";
import { ConfigProvider, Context, Effect, Exit, Fiber, Layer, Option, Scope, Stream } from "effect";
import { Lock } from "spacefn";
import { BusService as Bus, KvService as Kv, RateLimitStore } from "spacefn/internal/runtime";

import { BUFFER } from "../../src/bun/bus.ts";
import { redisCapabilities, redisClient, stateLayer } from "../../src/bun/redis.ts";
import { build } from "./helpers.ts";

type State = Kv | Lock | RateLimitStore | Bus;

// A real server, when one is given: SPACE_TEST_REDIS_URL=redis://localhost:6379.
const url = process.env.SPACE_TEST_REDIS_URL;

/** Kv, Lock, RateLimitStore and Bus as one process opens them. */
const stores: ReadonlyArray<readonly [name: string, open: () => Layer.Layer<State, unknown>]> = [
	[
		"memory",
		() => stateLayer.pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({})))),
	],
	...(url ? [["redis", () => Layer.provide(redisCapabilities, redisClient(url))] as const] : []),
];

/** A key no other run uses, since a Redis server outlives the tests. */
const fresh = () => crypto.randomUUID();

const get = <I, S>(tag: Context.Key<I, S>, layer: Layer.Layer<State, unknown>) =>
	build(tag, layer as Layer.Layer<I, unknown>);

describe.each(stores)("state on %s", (_, open) => {
	it.live("Kv reads what was set, until its TTL passes", () =>
		Effect.gen(function* () {
			const kv = yield* get(Kv, open());
			const [a, b] = [fresh(), fresh()];
			yield* kv.set(a, "1", { ttl: "300 millis" });
			yield* kv.set(b, "2");
			expect(yield* kv.get(a)).toEqual(Option.some("1"));
			yield* Effect.sleep("400 millis");
			expect(yield* kv.get(a)).toEqual(Option.none());
			expect(yield* kv.get(b)).toEqual(Option.some("2"));
			yield* kv.delete(b);
			expect(yield* kv.get(b)).toEqual(Option.none());
			expect(yield* Effect.flip(kv.set(b, "3", { ttl: "0 millis" }))).toMatchObject({
				_tag: "KvError",
			});
		}).pipe(Effect.scoped),
	);

	it.live("RateLimitStore counts in fixed windows", () =>
		Effect.gen(function* () {
			const limiter = yield* get(RateLimitStore, open());
			const key = fresh();
			const first = yield* limiter.hit(key, 300);
			expect(first.count).toBe(1);
			const second = yield* limiter.hit(key, 300);
			expect(second.count).toBe(2);
			expect(Math.abs(second.resetAt - first.resetAt)).toBeLessThan(50);
			yield* Effect.sleep("400 millis");
			expect((yield* limiter.hit(key, 300)).count).toBe(1);
		}).pipe(Effect.scoped),
	);

	it.live("Lock takes a free or expired key, and frees it only for its holder", () =>
		Effect.gen(function* () {
			const lock = yield* get(Lock, open());
			const key = fresh();
			expect(yield* lock.acquire(key, "one", 60_000)).toBe(true);
			expect(yield* lock.acquire(key, "two", 60_000)).toBe(false);
			yield* lock.release(key, "two");
			expect(yield* lock.acquire(key, "two", 60_000)).toBe(false);
			yield* lock.release(key, "one");
			expect(yield* lock.acquire(key, "two", 300)).toBe(true);
			yield* Effect.sleep("400 millis");
			expect(yield* lock.acquire(key, "three", 60_000)).toBe(true);
			yield* lock.release(key, "two");
			expect(yield* lock.acquire(key, "four", 60_000)).toBe(false);
		}).pipe(Effect.scoped),
	);

	it.live("Bus delivers what is published after subscribing", () =>
		Effect.gen(function* () {
			const bus = yield* get(Bus, open());
			const topic = fresh();
			yield* bus.publish(topic, "before");
			const stream = yield* bus.subscribe(topic);
			const received = yield* Effect.forkChild(Stream.runCollect(Stream.take(stream, 2)));
			yield* bus.publish(topic, "one");
			yield* bus.publish(topic, "two");
			expect([...(yield* Fiber.join(received))]).toEqual(["one", "two"]);
		}).pipe(Effect.scoped),
	);
});

describe.skipIf(!url)("state on redis across processes", () => {
	const process = () => Layer.provide(redisCapabilities, redisClient(url!));

	it.live("keeps Apps with different REDIS_PREFIX apart", () =>
		Effect.gen(function* () {
			const under = (REDIS_PREFIX: string) =>
				stateLayer.pipe(
					Layer.provide(
						ConfigProvider.layer(ConfigProvider.fromUnknown({ REDIS_URL: url, REDIS_PREFIX })),
					),
				);
			const a = yield* get(Kv, under(`${fresh()}:`));
			const b = yield* get(Kv, under(`${fresh()}:`));
			const key = fresh();
			yield* a.set(key, "a");
			expect(yield* b.get(key)).toEqual(Option.none());
			expect(yield* a.get(key)).toEqual(Option.some("a"));
		}).pipe(Effect.scoped),
	);

	it.live("Bus delivers across processes", () =>
		Effect.gen(function* () {
			const web = yield* get(Bus, process());
			const jobs = yield* get(Bus, process());
			const topic = fresh();
			const stream = yield* web.subscribe(topic);
			const received = yield* Effect.forkChild(Stream.runCollect(Stream.take(stream, 2)));
			yield* jobs.publish(topic, "changed");
			yield* web.publish(topic, "local");
			expect([...(yield* Fiber.join(received))].sort()).toEqual(["changed", "local"]);
		}).pipe(Effect.scoped),
	);

	it.live("keeps only the newest messages for a subscriber that doesn't read", () =>
		Effect.gen(function* () {
			const bus = yield* get(Bus, process());
			const topic = fresh();
			const stream = yield* bus.subscribe(topic);
			for (let i = 0; i < BUFFER + 10; i++) yield* bus.publish(topic, String(i));
			yield* Effect.sleep("200 millis");
			expect(yield* Stream.runHead(stream)).toEqual(Option.some("10"));
		}).pipe(Effect.scoped),
	);

	it.live("Bus.join shows who is there across processes, and when they leave", () =>
		Effect.gen(function* () {
			const web = yield* get(Bus, process());
			const jobs = yield* get(Bus, process());
			const room = fresh();
			const ann = yield* Scope.make();
			yield* jobs.join(room, '"ann"').pipe(Scope.provide(ann));
			const signals = yield* web.join(room, '"bob"');
			const seen = yield* Effect.forkChild(
				Stream.runCollect(
					Stream.take(
						Stream.filter(signals, (s) => s._tag !== "Join"),
						2,
					),
				),
			);
			yield* Effect.sleep("50 millis");
			yield* Scope.close(ann, Exit.void);
			const [sync, left] = yield* Fiber.join(seen);
			expect(sync?._tag === "Sync" && sync.entries.map((e) => e.member).sort()).toEqual([
				'"ann"',
				'"bob"',
			]);
			expect(left).toMatchObject({ _tag: "Leave", member: '"ann"' });
		}).pipe(Effect.scoped),
	);
});
