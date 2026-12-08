import { join } from "node:path";

import { describe, expect, it } from "@effect/vitest";
import { createClient } from "@libsql/client";
import { Effect, Layer, Option } from "effect";
import { TestClock } from "effect/testing";
import { Kv, Lock } from "spacefn";
import { RateLimiter } from "spacefn/internal/runtime";

import { kvLayer } from "../../src/node/kv.ts";
import { lockLayer } from "../../src/node/lock.ts";
import { rateLimiterLayer } from "../../src/node/rate-limiter.ts";
import { dir, stateAt } from "./helpers.ts";

describe("state database", () => {
	it.live("opens a new file while another server holds its lock", () =>
		Effect.gen(function* () {
			// Not in WAL mode yet, and locked: the state of a first start by two servers at once.
			const other = createClient({ url: `file:${join(dir, "together.db")}` });
			yield* Effect.promise(async () => {
				await other.execute("CREATE TABLE held (a)");
				const write = await other.transaction("write");
				await write.execute("INSERT INTO held VALUES (1)");
				setTimeout(() => void write.commit().then(() => other.close()), 300);
			});
			yield* Layer.build(stateAt("together.db"));
		}).pipe(Effect.scoped),
	);

	it.effect("Kv expires keys", () =>
		Effect.gen(function* () {
			const kv = yield* Kv;
			yield* kv.set("a", "1", { ttl: "1 minute" });
			yield* kv.set("b", "2");
			expect(yield* kv.get("a")).toEqual(Option.some("1"));
			yield* TestClock.adjust("2 minutes");
			expect(yield* kv.get("a")).toEqual(Option.none());
			expect(yield* kv.get("b")).toEqual(Option.some("2"));
			yield* kv.delete("b");
			expect(yield* kv.get("b")).toEqual(Option.none());
			expect(yield* Effect.flip(kv.set("c", "3", { ttl: "0 millis" }))).toMatchObject({
				_tag: "KvError",
			});
			expect(yield* kv.get("c")).toEqual(Option.none());
		}).pipe(Effect.provide(kvLayer.pipe(Layer.provide(stateAt("kv.db"))))),
	);

	it.effect("RateLimiter counts in fixed windows", () =>
		Effect.gen(function* () {
			const limiter = yield* RateLimiter;
			expect((yield* limiter.hit("k", 60_000)).count).toBe(1);
			const second = yield* limiter.hit("k", 60_000);
			expect(second).toEqual({ count: 2, resetAt: 60_000 });
			yield* TestClock.adjust("61 seconds");
			expect(yield* limiter.hit("k", 60_000)).toEqual({ count: 1, resetAt: 121_000 });
		}).pipe(Effect.provide(rateLimiterLayer.pipe(Layer.provide(stateAt("rate.db"))))),
	);

	it.effect("Lock takes a free or expired row, and frees it only for its holder", () =>
		Effect.gen(function* () {
			const lock = yield* Lock;
			expect(yield* lock.acquire("lock:a", "one", 60_000)).toBe(true);
			expect(yield* lock.acquire("lock:a", "two", 60_000)).toBe(false);
			yield* lock.release("lock:a", "two");
			expect(yield* lock.acquire("lock:a", "two", 60_000)).toBe(false);
			yield* lock.release("lock:a", "one");
			expect(yield* lock.acquire("lock:a", "two", 60_000)).toBe(true);
			yield* TestClock.adjust("61 seconds");
			expect(yield* lock.acquire("lock:a", "three", 60_000)).toBe(true);
			yield* lock.release("lock:a", "two");
			expect(yield* lock.acquire("lock:a", "four", 60_000)).toBe(false);
		}).pipe(Effect.provide(lockLayer.pipe(Layer.provide(stateAt("lock.db"))))),
	);
});
