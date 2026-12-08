import { Clock, Effect, FiberSet } from "effect";
import type { Scheduled } from "spacefn";
import { cronMatches, runSchedule, scheduleCrons } from "spacefn/internal/runtime";

import { SpaceState, atMostEvery } from "./state.ts";

/** How long a minute's claims are kept: far longer than two servers' clocks differ. */
const CLAIMS_KEPT = 24 * 60 * 60_000;

/**
 * A running task holds a lock this long, renewed while it runs, so a server
 * that died mid-task blocks the next run for a minute at most.
 */
const LOCK_MILLIS = 60_000;

/**
 * Runs the schedule in this process: at the start of each minute, every task
 * whose cron matches (in UTC, or in its own timezone), each in the background so a slow one doesn't
 * delay the next minute. A cron's minute is first claimed in the state
 * database, so servers that share it run each task once between them. A minute
 * the process was down for is skipped.
 *
 * A task never runs beside itself: one still running when it is due again (on
 * this server or another) skips that run, with a warning. Once `stop`
 * completes no more tasks start, and it ends when the running ones finish.
 */
export const runScheduler = (
	tasks: readonly Scheduled[],
	stop: Effect.Effect<void> = Effect.never,
) =>
	Effect.gen(function* () {
		const sql = yield* SpaceState;
		const crons = scheduleCrons(tasks);
		const sweep = atMostEvery(60 * 60_000);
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
		/** `task`, skipped while an earlier run of it holds its lock. */
		const alone = (task: Scheduled, index: number): Scheduled => {
			const key = `schedule:${index}:${task.name}`;
			const owner = crypto.randomUUID();
			const lock = Effect.gen(function* () {
				const now = yield* Clock.currentTimeMillis;
				const rows = yield* sql<{ key: string }>`
					INSERT INTO space_lock (key, owner, expires_at)
					VALUES (${key}, ${owner}, ${now + LOCK_MILLIS})
					ON CONFLICT (key) DO UPDATE SET owner = excluded.owner, expires_at = excluded.expires_at
					WHERE space_lock.expires_at <= ${now}
					RETURNING key`;
				return rows.length > 0;
			});
			const renew = Effect.gen(function* () {
				const now = yield* Clock.currentTimeMillis;
				yield* sql`
					UPDATE space_lock SET expires_at = ${now + LOCK_MILLIS}
					WHERE key = ${key} AND owner = ${owner}`;
			}).pipe(Effect.ignore, Effect.delay(LOCK_MILLIS / 3), Effect.forever);
			const unlock = sql`DELETE FROM space_lock WHERE key = ${key} AND owner = ${owner}`.pipe(
				Effect.ignore,
			);
			return {
				...task,
				effect: Effect.gen(function* () {
					if (!(yield* lock))
						return yield* Effect.logWarning(
							`Scheduled ${task.name} is still running, so this run is skipped`,
						);
					yield* Effect.forkScoped(renew);
					yield* Effect.ensuring(task.effect, unlock);
				}).pipe(Effect.scoped),
			};
		};
		const guarded = tasks.map(alone);
		const running = yield* FiberSet.make<void>();
		const loop = Effect.forever(
			Effect.gen(function* () {
				const now = yield* Clock.currentTimeMillis;
				const minute = now - (now % 60_000) + 60_000;
				yield* Effect.sleep(minute - now);
				const at = new Date(minute);
				for (const cron of crons)
					if (cronMatches(cron, at) && (yield* claim(cron, minute)))
						yield* FiberSet.run(
							running,
							Effect.asVoid(Effect.exit(runSchedule(guarded, cron, at))),
						);
				yield* sweep(
					minute,
					sql`DELETE FROM space_schedule WHERE minute < ${minute - CLAIMS_KEPT}`.pipe(
						Effect.ignore,
					),
				);
			}),
		);
		yield* Effect.raceFirst(loop, stop);
		yield* FiberSet.awaitEmpty(running);
	}).pipe(Effect.scoped);
