import { describe, expect, it } from "@effect/vitest";
import { Clock, Deferred, Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import { Lock, Schedule } from "spacefn";

import { runScheduler } from "../../src/bun/scheduler.ts";
import { build } from "./helpers.ts";

const settle = Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 50)));

/** One minute at a time, with real time for the locks to answer before and after each. */
const minutes = (count: number) =>
	Effect.gen(function* () {
		yield* settle;
		for (let i = 0; i < count; i++) {
			yield* TestClock.adjust("1 minute");
			yield* settle;
		}
	});

describe("runScheduler", () => {
	it.effect("runs each task at the start of the minutes its cron matches, failing or not", () =>
		Effect.gen(function* () {
			const ran: string[] = [];
			const task = (name: string, fails = false) =>
				Effect.gen(function* () {
					ran.push(`${name}@${(yield* Clock.currentTimeMillis) / 60_000}`);
					if (fails) return yield* Effect.fail("boom");
				});
			const fiber = yield* Effect.forkChild(
				runScheduler([
					Schedule.cron("*/2 * * * *").run(task("often")),
					Schedule.hourlyAt(1).run(task("broken", true)),
				]),
			);
			yield* minutes(5);
			yield* Fiber.interrupt(fiber);
			expect(ran).toEqual(["broken@1", "often@2", "often@4"]);
		}).pipe(Effect.provide(Lock.memory)),
	);

	it.effect("runs a task once a minute between servers that share their locks", () =>
		Effect.gen(function* () {
			const ran: string[] = [];
			const locks = Layer.succeed(Lock, yield* build(Lock, Lock.memory));
			const server = (name: string) =>
				runScheduler([Schedule.everyMinute().run(Effect.sync(() => ran.push(name)))]).pipe(
					Effect.provide(locks),
					Effect.forkChild,
				);
			const fibers = [yield* server("a"), yield* server("b")];
			yield* minutes(3);
			yield* Fiber.interruptAll(fibers);
			expect(ran.length).toBe(3);
		}).pipe(Effect.scoped),
	);

	it.effect("skips a task that is still running, and finishes it when told to stop", () =>
		Effect.gen(function* () {
			const ran: string[] = [];
			const stop = yield* Deferred.make<void>();
			const slow = Effect.gen(function* () {
				ran.push("start");
				yield* Effect.sleep("150 seconds");
				ran.push("end");
			});
			const fiber = yield* Effect.forkChild(
				runScheduler([Schedule.everyMinute().run(slow)], Deferred.await(stop)),
			);
			// Due at minutes 1, 2 and 3: the first run ends at 3.5, so 2 and 3 are skipped.
			yield* minutes(3);
			expect(ran).toEqual(["start"]);
			yield* Deferred.succeed(stop, undefined);
			yield* minutes(1);
			yield* Fiber.join(fiber);
			expect(ran).toEqual(["start", "end"]);
		}).pipe(Effect.provide(Lock.memory)),
	);
});
