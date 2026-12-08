import { describe, expect, it } from "@effect/vitest";
import { DateTime, Effect, Layer, Option, Ref, Schema } from "effect";
import { Persistable, PersistedCache, Persistence } from "effect/persistence";
import { TestClock } from "effect/testing";

import { Cache } from "../src/services/cache.ts";
import { Kv, kvBacking } from "../src/services/kv.ts";

class Shop extends Schema.Class<Shop>("Shop")({
	slug: Schema.String,
	openedAt: Schema.DateTimeUtc,
}) {}

const Shops = Cache.make("shops", { value: Schema.Array(Shop), ttl: "10 minutes" });
const acme = new Shop({ slug: "acme", openedAt: DateTime.makeUnsafe("2026-12-04T10:00:00Z") });

describe("Cache", () => {
	it.effect("runs the effect once and decodes what it stored", () =>
		Effect.gen(function* () {
			const runs = yield* Ref.make(0);
			const list = Ref.update(runs, (n) => n + 1).pipe(Effect.as([acme] as const));
			const first = yield* Shops.remember(list);
			const second = yield* Shops.remember(list);
			expect(yield* Ref.get(runs)).toBe(1);
			expect(second[0]).toBeInstanceOf(Shop);
			expect(DateTime.isDateTime(second[0]!.openedAt)).toBe(true);
			expect(second).toEqual(first);
			expect(Option.isSome(yield* Kv.get("cache:shops"))).toBe(true);
		}).pipe(Effect.provide(Kv.memory)),
	);

	it.live("runs the effect once for callers that miss together", () =>
		Effect.gen(function* () {
			const runs = yield* Ref.make(0);
			const slow = Ref.update(runs, (n) => n + 1).pipe(
				Effect.andThen(Effect.sleep("30 millis")),
				Effect.as([acme] as const),
			);
			const all = yield* Effect.all(
				Array.from({ length: 25 }, () => Shops.remember(slow)),
				{ concurrency: "unbounded" },
			);
			expect(yield* Ref.get(runs)).toBe(1);
			expect(all.every((shops) => shops[0] instanceof Shop)).toBe(true);
		}).pipe(Effect.provide(Kv.memory)),
	);

	it.live("lets a waiter run its own when the first run fails", () =>
		Effect.gen(function* () {
			const runs = yield* Ref.make(0);
			const flaky = Ref.updateAndGet(runs, (n) => n + 1).pipe(
				Effect.tap(() => Effect.sleep("30 millis")),
				Effect.flatMap((n) => (n === 1 ? Effect.fail("down") : Effect.succeed([acme] as const))),
			);
			const [first, second] = yield* Effect.all(
				[Effect.exit(Shops.remember(flaky)), Effect.exit(Shops.remember(flaky))],
				{ concurrency: "unbounded" },
			);
			expect([first._tag, second._tag]).toEqual(["Failure", "Success"]);
			expect(yield* Ref.get(runs)).toBe(2);
		}).pipe(Effect.provide(Kv.memory)),
	);

	it.effect("runs it again after the TTL or forget", () =>
		Effect.gen(function* () {
			const runs = yield* Ref.make(0);
			const list = Ref.update(runs, (n) => n + 1).pipe(Effect.as([acme] as const));
			yield* Shops.remember(list);
			yield* TestClock.adjust("11 minutes");
			yield* Shops.remember(list);
			yield* Shops.forget();
			yield* Shops.remember(list);
			expect(yield* Ref.get(runs)).toBe(3);
		}).pipe(Effect.provide(Kv.memory)),
	);

	it.effect("reads an entry that no longer decodes as a miss", () =>
		Effect.gen(function* () {
			yield* Kv.set("cache:shops", JSON.stringify([{ slug: 1 }]));
			expect(yield* Shops.get()).toEqual(Option.none());
			expect(yield* Shops.remember(Effect.succeed([acme]))).toEqual([acme]);
		}).pipe(Effect.provide(Kv.memory)),
	);

	it.effect("reads a damaged persisted entry as a miss", () =>
		Effect.gen(function* () {
			const store = yield* (yield* Persistence.BackingPersistence).make("rates");
			yield* Kv.set("persist:rates:EUR", "{not json");
			yield* Kv.set("persist:rates:USD", "1");
			yield* store.set("GBP", { rate: 1.3 }, undefined);
			expect(yield* store.get("EUR")).toBeUndefined();
			expect(yield* store.getMany(["EUR", "USD", "GBP"])).toEqual([
				undefined,
				undefined,
				{ rate: 1.3 },
			]);
		}).pipe(Effect.scoped, Effect.provide(kvBacking.pipe(Layer.provideMerge(Kv.memory)))),
	);

	it.effect("backs a PersistedCache with Kv, so a restart reads what the last run stored", () =>
		Effect.gen(function* () {
			class Rate extends Persistable.Class<{ payload: { currency: string } }>()("Rate", {
				primaryKey: ({ currency }) => currency,
				success: Schema.Number,
			}) {}
			const lookups = yield* Ref.make(0);
			// A fresh PersistedCache, with an empty in-memory cache, as after a restart.
			const run = Effect.scoped(
				Effect.gen(function* () {
					const rates = yield* PersistedCache.make(
						(rate: Rate) =>
							Ref.update(lookups, (n) => n + 1).pipe(Effect.as(rate.currency === "EUR" ? 1.1 : 1)),
						{ storeId: "rates", timeToLive: () => "1 hour" },
					);
					return [
						yield* rates.get(new Rate({ currency: "EUR" })),
						yield* rates.get(new Rate({ currency: "EUR" })),
					];
				}),
			);
			const kv = Layer.fresh(Kv.memory);
			const both = Effect.gen(function* () {
				return [yield* run, yield* run];
			}).pipe(Effect.provide(Cache.persistence.pipe(Layer.provideMerge(kv))));
			expect(yield* both).toEqual([
				[1.1, 1.1],
				[1.1, 1.1],
			]);
			expect(yield* Ref.get(lookups)).toBe(1);
		}),
	);
});
