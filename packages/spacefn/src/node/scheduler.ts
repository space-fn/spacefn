import { Clock, Effect } from "effect";
import type { Scheduled } from "spacefn";
import { cronMatches, runSchedule, scheduleCrons } from "spacefn/internal/runtime";

/**
 * Runs the entry's `schedule` at the start of each UTC minute its tasks'
 * cron expressions match, forever. Each run is forked, so a long task doesn't
 * delay the next minute. Run it in one process only, or tasks run once per
 * process.
 */
export const runScheduler = (tasks: readonly Scheduled[]) =>
	Effect.gen(function* () {
		const crons = scheduleCrons(tasks);
		return yield* Effect.forever(
			Effect.gen(function* () {
				const now = yield* Clock.currentTimeMillis;
				const minute = now - (now % 60_000) + 60_000;
				yield* Effect.sleep(minute - now);
				const at = new Date(minute);
				for (const cron of crons)
					if (cronMatches(cron, at))
						// Failures are logged by runSchedule; the next minute runs regardless.
						yield* Effect.forkChild(Effect.asVoid(Effect.exit(runSchedule(tasks, cron))));
			}),
		);
	});
