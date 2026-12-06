import { Clock, Effect } from "effect";
import type { Scheduled } from "spacefn";
import { cronMatches, runSchedule, scheduleCrons } from "spacefn/internal/runtime";

import { SpaceState, throttled } from "./state.ts";

/** How long a minute's claims are kept: far longer than two servers' clocks differ. */
const CLAIMS_KEPT = 24 * 60 * 60_000;

/**
 * Runs the schedule in this process: at the start of each minute, every task
 * whose cron (in UTC) matches, each in the background so a slow one doesn't
 * delay the next minute. A cron's minute is first claimed in the state
 * database, so servers that share it run each task once between them. A minute
 * the process was down for is skipped.
 */
export const runScheduler = (tasks: readonly Scheduled[]) =>
	Effect.gen(function* () {
		const sql = yield* SpaceState;
		const crons = scheduleCrons(tasks);
		const sweep = throttled(60 * 60_000);
		/** True for the one server whose row went in. One that can't tell leaves the minute to the others. */
		const claim = (cron: string, minute: number) =>
			sql<{ cron: string }>`
				INSERT INTO space_schedule (cron, minute) VALUES (${cron}, ${minute})
				ON CONFLICT DO NOTHING RETURNING cron`.pipe(
				Effect.map((rows) => rows.length > 0),
				Effect.catchCause((cause) =>
					Effect.as(
						Effect.logWarning(`The schedule's ${cron} wasn't claimed, so not run`, cause),
						false,
					),
				),
			);
		return yield* Effect.forever(
			Effect.gen(function* () {
				const now = yield* Clock.currentTimeMillis;
				const minute = now - (now % 60_000) + 60_000;
				yield* Effect.sleep(minute - now);
				const at = new Date(minute);
				for (const cron of crons)
					if (cronMatches(cron, at) && (yield* claim(cron, minute)))
						yield* Effect.forkChild(Effect.asVoid(Effect.exit(runSchedule(tasks, cron))));
				yield* sweep(
					minute,
					sql`DELETE FROM space_schedule WHERE minute < ${minute - CLAIMS_KEPT}`.pipe(
						Effect.ignore,
					),
				);
			}),
		);
	});
