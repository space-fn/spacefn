import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Option, Schema } from "effect";
import { TestClock } from "effect/testing";

import { Lock } from "../src/services/lock.ts";

const ShopSync = Lock.make("shop-sync", { key: Schema.String, ttl: "1 minute" });
const Report = Lock.make("report", { ttl: "1 minute" });

describe("Lock", () => {
	it.effect("gives a key to one holder at a time", () =>
		Effect.gen(function* () {
			const first = yield* ShopSync.acquire("a");
			expect(Option.isSome(first)).toBe(true);
			expect(yield* ShopSync.acquire("a")).toEqual(Option.none());
			// Another key, and another declaration, are other Locks.
			expect(Option.isSome(yield* ShopSync.acquire("b"))).toBe(true);
			expect(Option.isSome(yield* Report.acquire())).toBe(true);
		}).pipe(Effect.provide(Lock.memory)),
	);

	it.effect("is released only by its holder's token", () =>
		Effect.gen(function* () {
			const { token } = Option.getOrThrow(yield* Report.acquire());
			yield* Report.release("someone-else");
			expect(yield* Report.acquire()).toEqual(Option.none());
			yield* Report.release(token);
			expect(Option.isSome(yield* Report.acquire())).toBe(true);
		}).pipe(Effect.provide(Lock.memory)),
	);

	it.effect("is free for anyone once its ttl passes", () =>
		Effect.gen(function* () {
			const { token } = Option.getOrThrow(yield* ShopSync.acquire("a"));
			yield* TestClock.adjust("61 seconds");
			expect(Option.isSome(yield* ShopSync.acquire("a"))).toBe(true);
			// The old holder's token no longer frees it.
			yield* ShopSync.release("a", token);
			expect(yield* ShopSync.acquire("a")).toEqual(Option.none());
		}).pipe(Effect.provide(Lock.memory)),
	);

	it.effect("with runs while holding it and frees it after, failed or not", () =>
		Effect.gen(function* () {
			expect(yield* Report.with()(Effect.succeed(1))).toBe(1);
			const failed = yield* Effect.exit(Report.with()(Effect.fail("boom")));
			expect(Exit.isFailure(failed)).toBe(true);
			expect(Option.isSome(yield* Report.acquire())).toBe(true);
		}).pipe(Effect.provide(Lock.memory)),
	);

	it.effect("with fails at once with LockTaken while it is held", () =>
		Effect.gen(function* () {
			yield* ShopSync.acquire("a");
			const error = yield* Effect.flip(ShopSync.with("a")(Effect.succeed(1)));
			expect(error).toMatchObject({ _tag: "LockTaken", lock: "shop-sync" });
			expect(yield* ShopSync.with("b")(Effect.succeed(2))).toBe(2);
		}).pipe(Effect.provide(Lock.memory)),
	);

	it.effect("with waits for the holder up to wait", () =>
		Effect.gen(function* () {
			const { token } = Option.getOrThrow(yield* Report.acquire());
			const waiting = yield* Effect.forkChild(
				Report.with({ wait: "5 seconds" })(Effect.succeed("ran")),
			);
			yield* TestClock.adjust("2 seconds");
			yield* Report.release(token);
			yield* TestClock.adjust("2 seconds");
			expect(yield* Fiber.join(waiting)).toBe("ran");

			yield* Report.acquire();
			const late = yield* Effect.forkChild(
				Effect.flip(Report.with({ wait: "5 seconds" })(Effect.succeed("ran"))),
			);
			yield* TestClock.adjust("6 seconds");
			expect(yield* Fiber.join(late)).toMatchObject({ _tag: "LockTaken" });
		}).pipe(Effect.provide(Lock.memory)),
	);

	it("needs a ttl above zero", () => {
		expect(() => Lock.make("never", { ttl: "0 millis" })).toThrow(RangeError);
	});

	it("takes only keys of its Schema", () => {
		// @ts-expect-error: a keyed Lock needs its key.
		void ShopSync.acquire();
		// @ts-expect-error: a Lock with no key takes none.
		void Report.acquire("a");
		// @ts-expect-error: the key is a string.
		void ShopSync.acquire(1);
	});
});
