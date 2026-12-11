import { Clock, Duration, Effect, Fiber, Layer, Option } from "effect";
import { Queue, QueueError, type AnyJob } from "spacefn";
import {
	consumeBatch,
	delayMillis,
	encodeBody,
	failedOf,
	jobsByQueue,
	queueConcurrency,
	type Delivery,
} from "spacefn/internal/runtime";

import { FailedStore } from "./failed-jobs.ts";
import { QueueStore, type Claimed } from "./queue-store.ts";

/** Messages claimed at once, as on Cloudflare, or the queue's concurrency when that is more. */
const BATCH_SIZE = 10;
/**
 * A claimed message is delivered again if it isn't settled by then, i.e. its
 * process died. The lease is renewed while the handler runs, so a long one
 * keeps it.
 */
const LEASE_MILLIS = 60_000;
/** How often an idle consumer looks for due messages. */
const IDLE_POLL = Duration.seconds(1);

/**
 * Queue on the {@link QueueStore} (Redis, or memory): a message is due once its
 * delay passes, for any delay. Bodies are stored as JSON text, as on the other
 * Platforms. A given-up Job goes to Postgres when there is a {@link FailedStore}.
 */
export const queueLayer: Layer.Layer<Queue, never, QueueStore> = Layer.effect(
	Queue,
	Effect.gen(function* () {
		const store = yield* QueueStore;
		const failed = yield* Effect.serviceOption(FailedStore);
		return {
			send: (queue, body, options) =>
				Effect.gen(function* () {
					const json = yield* encodeBody(queue, body);
					const delay = yield* delayMillis(queue, options);
					const now = yield* Clock.currentTimeMillis;
					const of = failedOf(queue);
					yield* (
						of !== undefined && Option.isSome(failed)
							? failed.value.keep(of, json, now)
							: Effect.asVoid(store.send(queue, json, now + delay, now))
					).pipe(
						Effect.mapError(
							(cause) => new QueueError({ queue, message: "The message wasn't stored", cause }),
						),
					);
				}),
		};
	}),
);

/**
 * The stored body; one that can't be read is undefined, which isn't a Job, so
 * it is dropped.
 */
const bodyOf = (message: Claimed): unknown => {
	try {
		return message.body === undefined ? undefined : JSON.parse(message.body);
	} catch {
		return undefined;
	}
};

/**
 * Claims due messages of `queue` and runs them with its `jobs`, forever.
 * Several processes can run this: a claim is atomic, so each message goes
 * to one of them. How often a failing Job is retried is the Job's `tries`.
 *
 * It ends once `stop` completes: the Job in hand finishes, and the claimed
 * messages not started yet are handed back.
 */
export const consumeQueue = (
	queue: string,
	jobs: readonly AnyJob[],
	stop: Effect.Effect<void> = Effect.never,
) =>
	Effect.gen(function* () {
		const store = yield* QueueStore;
		// Up to the queue's concurrency at once, so a batch holds at least that many.
		const concurrency = queueConcurrency(jobs) ?? 1;
		const batchSize = Math.max(BATCH_SIZE, concurrency);
		let stopping = false;
		const watch = yield* Effect.forkChild(
			Effect.andThen(
				stop,
				Effect.sync(() => void (stopping = true)),
			),
		);
		const idle = Effect.raceFirst(Effect.sleep(IDLE_POLL), stop);
		const claim = Effect.flatMap(Clock.currentTimeMillis, (now) =>
			store.claim(queue, now, now + LEASE_MILLIS, batchSize),
		);
		const delivery = (message: Claimed, unsettled: Set<string>): Delivery => {
			const settle = Effect.sync(() => void unsettled.delete(message.id));
			return {
				id: message.id,
				body: bodyOf(message),
				attempts: message.attempts,
				ack: store.remove(queue, message.id).pipe(Effect.andThen(settle), Effect.orDie),
				retry: (delay) =>
					Effect.gen(function* () {
						const now = yield* Clock.currentTimeMillis;
						const at = now + (delay === undefined ? 0 : Duration.toMillis(delay));
						yield* store.retry(queue, message.id, at);
						yield* settle;
					}).pipe(Effect.orDie),
			};
		};
		const renew = (unsettled: ReadonlySet<string>) =>
			Effect.flatMap(Clock.currentTimeMillis, (now) =>
				store.renew(queue, [...unsettled], now, now + LEASE_MILLIS),
			).pipe(Effect.ignore, Effect.delay(LEASE_MILLIS / 3), Effect.forever);
		const release = (ids: readonly string[]) => store.release(queue, ids).pipe(Effect.ignore);
		const once = Effect.gen(function* () {
			const messages = yield* claim;
			if (messages.length === 0) return yield* idle;
			const unsettled = new Set(messages.map((message) => message.id));
			yield* Effect.forkScoped(renew(unsettled));
			yield* consumeBatch(
				queue,
				jobs,
				messages.map((message) => delivery(message, unsettled)),
				() => stopping,
				undefined,
				concurrency,
			).pipe(
				// Interrupted mid-batch, the rest is handed back now instead of when the lease ends.
				Effect.onInterrupt(() => release([...unsettled])),
			);
			// Stopped mid-batch: the same for the messages it didn't start.
			yield* release([...unsettled]);
		}).pipe(
			Effect.scoped,
			// A Redis hiccup shouldn't end the consumer.
			Effect.catchCause((cause) =>
				Effect.logError(`Queue ${queue}: polling failed`, cause).pipe(Effect.andThen(idle)),
			),
		);
		while (!stopping) yield* once;
		yield* Fiber.interrupt(watch);
	});

/** The queues of the entry's `jobs`, each with its Jobs, at once. */
export const consumeQueues = (jobs: readonly AnyJob[], stop: Effect.Effect<void> = Effect.never) =>
	Effect.forEach(jobsByQueue(jobs), ([queue, queueJobs]) => consumeQueue(queue, queueJobs, stop), {
		concurrency: "unbounded",
		discard: true,
	});
