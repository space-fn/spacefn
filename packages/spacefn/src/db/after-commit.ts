import { Context, Effect, Exit } from "effect";

/**
 * What waits for the transaction it was asked in: Job dispatches. Unset
 * outside a transaction, where they run at once.
 */
export const AfterCommit = Context.Reference<Effect.Effect<void, unknown>[] | undefined>(
	"spacefn/AfterCommit",
	{ defaultValue: () => undefined },
);

/**
 * Runs `effect` through `transaction`, then what it deferred. A transaction
 * that fails defers nothing. A nested one (a savepoint) hands what it
 * deferred to the outer one, which runs it once it has committed.
 *
 * The data is committed by the time a deferred effect fails, so that failure
 * is a defect: it can't undo the transaction, and it must not pass unseen.
 */
export const deferring = <A, E, E2, R>(
	transaction: (effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E2, R>,
	effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E2, R> =>
	Effect.gen(function* () {
		const outer = yield* AfterCommit;
		const deferred: Effect.Effect<void, unknown>[] = [];
		const result = yield* transaction(Effect.provideService(effect, AfterCommit, deferred));
		if (outer) {
			outer.push(...deferred);
			return result;
		}
		const exits = yield* Effect.forEach(deferred, (run) => Effect.exit(run));
		const failed = exits.find(Exit.isFailure);
		if (failed) return yield* Effect.die(failed.cause);
		return result;
	});
