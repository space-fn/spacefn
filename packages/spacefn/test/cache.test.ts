import { describe, expect, it } from "@effect/vitest";
import { DateTime, Effect, Option, Ref, Schema } from "effect";
import { TestClock } from "effect/testing";

import { Cache } from "../src/services/cache.ts";
import { Kv } from "../src/services/kv.ts";

class Shop extends Schema.Class<Shop>("Shop")({
	slug: Schema.String,
	openedAt: Schema.DateTimeUtc,
}) {}

const Shops = Cache.key("shops", Schema.Array(Shop), { ttl: "10 minutes" });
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

	it.effect("runs it again after the TTL or forget", () =>
		Effect.gen(function* () {
			const runs = yield* Ref.make(0);
			const list = Ref.update(runs, (n) => n + 1).pipe(Effect.as([acme] as const));
			yield* Shops.remember(list);
			yield* TestClock.adjust("11 minutes");
			yield* Shops.remember(list);
			yield* Shops.forget;
			yield* Shops.remember(list);
			expect(yield* Ref.get(runs)).toBe(3);
		}).pipe(Effect.provide(Kv.memory)),
	);

	it.effect("reads an entry that no longer decodes as a miss", () =>
		Effect.gen(function* () {
			yield* Kv.set("cache:shops", JSON.stringify([{ slug: 1 }]));
			expect(yield* Shops.get).toEqual(Option.none());
			expect(yield* Shops.remember(Effect.succeed([acme]))).toEqual([acme]);
		}).pipe(Effect.provide(Kv.memory)),
	);
});
