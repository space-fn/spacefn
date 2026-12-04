import { describe, expect, it } from "@effect/vitest";
import { Clock, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { Schedule } from "spacefn";

import { runScheduler } from "../../src/node/scheduler.ts";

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
			yield* TestClock.adjust("5 minutes");
			yield* Fiber.interrupt(fiber);
			expect(ran).toEqual(["broken@1", "often@2", "often@4"]);
		}),
	);
});
