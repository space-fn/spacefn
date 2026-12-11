import { Clock, Effect, FiberSet } from "effect";
import { Lock, type Scheduled } from "spacefn";
import { cronMatches, runSchedule, scheduleCrons } from "spacefn/internal/runtime";

/** How long a minute's claim is kept: far longer than two servers' clocks differ. */
const CLAIM_MILLIS = 10 * 60_000;

/**
 * A running task holds a lock this long, renewed while it runs, so a server
 * that died mid-task blocks the next run for a minute at most.
 */
const LOCK_MILLIS = 60_000;

/**
 * Runs the schedule in this process: at the start of each minute, every task
 * whose cron matches (in UTC, or in its own timezone), each in the background so a slow one doesn't
 * delay the next minute. A cron's minute is first claimed with {@link Lock}
 * (on Redis), so servers that share it run each task once between them. A minute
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
		const locks = yield* Lock;
		const crons = scheduleCrons(tasks);
		/** True for the one server that took the minute. One that can't tell leaves the minute to the others. */
		const claim = (cron: string, minute: number) =>
			locks
				.acquire(`schedule:${cron}:${minute}`, crypto.randomUUID(), CLAIM_MILLIS)
				.pipe(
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
			const lock = locks.acquire(key, owner, LOCK_MILLIS);
			// Taken again by its holder, as Lock has no extend: another server can only get in between when it is free.
			const renew = locks
				.release(key, owner)
				.pipe(Effect.andThen(lock), Effect.ignore, Effect.delay(LOCK_MILLIS / 3), Effect.forever);
			const unlock = Effect.ignore(locks.release(key, owner));
			return {
				...task,
				effect: Effect.gen(function* () {
					if (!(yield* Effect.orElseSucceed(lock, () => false)))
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
			}),
		);
		yield* Effect.raceFirst(loop, stop);
		yield* FiberSet.awaitEmpty(running);
	}).pipe(Effect.scoped);
