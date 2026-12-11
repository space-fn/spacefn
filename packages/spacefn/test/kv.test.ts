import { describe, expect, it } from "@effect/vitest";
import { Effect, Option, Schema } from "effect";
import { TestClock } from "effect/testing";

import { Kv as Typed } from "../src/services/kv-make.ts";
import { Kv } from "../src/services/kv.ts";

describe("Kv.memory", () => {
	it.effect("stores, reads and deletes values", () =>
		Effect.gen(function* () {
			const kv = yield* Kv;
			expect(yield* kv.get("a")).toEqual(Option.none());
			yield* kv.set("a", "1");
			expect(yield* kv.get("a")).toEqual(Option.some("1"));
			yield* kv.delete("a");
			expect(yield* kv.get("a")).toEqual(Option.none());
		}).pipe(Effect.provide(Kv.memory)),
	);

	it.effect("expires values after their ttl", () =>
		Effect.gen(function* () {
			const kv = yield* Kv;
			yield* kv.set("session", "s1", { ttl: "1 minute" });
			yield* TestClock.adjust("59 seconds");
			expect(yield* kv.get("session")).toEqual(Option.some("s1"));
			yield* TestClock.adjust("1 second");
			expect(yield* kv.get("session")).toEqual(Option.none());
		}).pipe(Effect.provide(Kv.memory)),
	);

	it.effect("refuses a ttl that isn't above zero and finite", () =>
		Effect.gen(function* () {
			const kv = yield* Kv;
			yield* kv.set("k", "kept");
			for (const ttl of [0, -1, Infinity, Number.NaN]) {
				const error = yield* Effect.flip(kv.set("k", "new", { ttl: ttl as never }));
				expect(error).toMatchObject({ _tag: "KvError", operation: "set", key: "k" });
				expect(String(error.cause)).toContain("above zero and finite");
			}
			expect(yield* kv.get("k")).toEqual(Option.some("kept"));
		}).pipe(Effect.provide(Kv.memory)),
	);

	it.effect("a new set replaces the value and its ttl", () =>
		Effect.gen(function* () {
			const kv = yield* Kv;
			yield* kv.set("k", "old", { ttl: "1 second" });
			yield* kv.set("k", "new");
			yield* TestClock.adjust("1 hour");
			expect(yield* kv.get("k")).toEqual(Option.some("new"));
		}).pipe(Effect.provide(Kv.memory)),
	);

	it.effect("each layer build starts empty", () =>
		Effect.gen(function* () {
			yield* Effect.gen(function* () {
				yield* (yield* Kv).set("a", "1");
			}).pipe(Effect.provide(Kv.memory));
			const value = yield* Effect.gen(function* () {
				return yield* (yield* Kv).get("a");
			}).pipe(Effect.provide(Kv.memory));
			expect(value).toEqual(Option.none());
		}),
	);
});

describe("Kv.make", () => {
	const Theme = Typed.make("theme", { value: Schema.Literals(["light", "dark"]) });
	const LastSeen = Typed.make("last-seen", { key: Schema.Number, value: Schema.Date });

	it.effect("stores one value under its name, as JSON", () =>
		Effect.gen(function* () {
			expect(yield* Theme.get()).toEqual(Option.none());
			yield* Theme.set("dark");
			expect(yield* Theme.get()).toEqual(Option.some("dark"));
			expect(yield* (yield* Kv).get("kv:theme")).toEqual(Option.some('"dark"'));
			yield* Theme.delete();
			expect(yield* Theme.get()).toEqual(Option.none());
		}).pipe(Effect.provide(Kv.memory)),
	);

	it.effect("stores one value per key, through the value's Schema", () =>
		Effect.gen(function* () {
			const at = new Date("2026-01-02T03:04:05.000Z");
			yield* LastSeen.set(1, at);
			expect(yield* LastSeen.get(1)).toEqual(Option.some(at));
			expect(yield* LastSeen.get(2)).toEqual(Option.none());
			expect(yield* (yield* Kv).get("kv:last-seen:1")).toEqual(
				Option.some('"2026-01-02T03:04:05.000Z"'),
			);
		}).pipe(Effect.provide(Kv.memory)),
	);

	it.effect("expires a value after its ttl", () =>
		Effect.gen(function* () {
			yield* Theme.set("light", { ttl: "1 minute" });
			yield* TestClock.adjust("1 minute");
			expect(yield* Theme.get()).toEqual(Option.none());
		}).pipe(Effect.provide(Kv.memory)),
	);

	it.effect("fails a read whose stored value no longer decodes", () =>
		Effect.gen(function* () {
			yield* (yield* Kv).set("kv:theme", '"blue"');
			const error = yield* Effect.flip(Theme.get());
			expect(error).toMatchObject({ _tag: "KvError", operation: "get", key: "kv:theme" });
		}).pipe(Effect.provide(Kv.memory)),
	);
});
