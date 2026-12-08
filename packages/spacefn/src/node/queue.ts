import { Clock, Duration, Effect, Fiber, Layer } from "effect";
import { Queue, QueueError, type AnyJob } from "spacefn";
import {
	consumeBatch,
	delayMillis,
	encodeBody,
	jobsByQueue,
	queueConcurrency,
	type Delivery,
} from "spacefn/internal/runtime";

import { SpaceState } from "./state.ts";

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
 * Queue on the state database: a message is a row, visible once its delay
 * passes, for any delay. Bodies are stored as JSON text, as on the other Platforms.
 */
export const queueLayer: Layer.Layer<Queue, never, SpaceState> = Layer.effect(
	Queue,
	Effect.gen(function* () {
		const sql = yield* SpaceState;
		return {
			send: (queue, body, options) =>
				Effect.gen(function* () {
					const json = yield* encodeBody(queue, body);
					const delay = yield* delayMillis(queue, options);
					const now = yield* Clock.currentTimeMillis;
					yield* sql`
							INSERT INTO space_queue (id, queue, body, visible_at, sent_at)
							VALUES (${crypto.randomUUID()}, ${queue}, ${json}, ${now + delay}, ${now})`.pipe(
						Effect.mapError(
							(cause) => new QueueError({ queue, message: "The message wasn't stored", cause }),
						),
					);
				}),
		};
	}),
);

interface Claimed {
	readonly id: string;
	readonly body: unknown;
	readonly attempts: number;
	readonly sent_at: number;
}

/**
 * The stored body; one that can't be read is undefined, which isn't a Job, so
 * it is dropped. Only JSON text is read: bytes were an earlier format,
 * and are not deserialized.
 */
const bodyOf = (row: Claimed): unknown => {
	try {
		return typeof row.body === "string" ? JSON.parse(row.body) : undefined;
	} catch {
		return undefined;
	}
};

/**
 * Claims due messages of `queue` and runs them with its `jobs`, forever.
 * Several processes can run this: a claim is one UPDATE, so each message goes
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
		const sql = yield* SpaceState;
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
		const claim = Effect.gen(function* () {
			const now = yield* Clock.currentTimeMillis;
			const rows = yield* sql<Claimed>`
				UPDATE space_queue SET attempts = attempts + 1, visible_at = ${now + LEASE_MILLIS}
				WHERE id IN (
					SELECT id FROM space_queue WHERE queue = ${queue} AND visible_at <= ${now}
					ORDER BY visible_at LIMIT ${batchSize}
				)
				RETURNING id, body, attempts, sent_at`;
			return [...rows].sort((a, b) => Number(a.sent_at) - Number(b.sent_at));
		});
		const delivery = (row: Claimed, unsettled: Set<string>): Delivery => {
			const attempts = Number(row.attempts);
			const settle = Effect.sync(() => void unsettled.delete(row.id));
			const drop = sql`DELETE FROM space_queue WHERE id = ${row.id}`.pipe(Effect.andThen(settle));
			return {
				id: row.id,
				body: bodyOf(row),
				attempts,
				ack: drop.pipe(Effect.orDie),
				retry: (delay) =>
					Effect.gen(function* () {
						const now = yield* Clock.currentTimeMillis;
						const at = now + (delay === undefined ? 0 : Duration.toMillis(delay));
						yield* sql`UPDATE space_queue SET visible_at = ${at} WHERE id = ${row.id}`;
						yield* settle;
					}).pipe(Effect.orDie),
			};
		};
		// Only rows still leased: one retried meanwhile keeps its new time.
		const renew = (unsettled: ReadonlySet<string>) =>
			Effect.gen(function* () {
				const now = yield* Clock.currentTimeMillis;
				for (const id of unsettled)
					yield* sql`
						UPDATE space_queue SET visible_at = ${now + LEASE_MILLIS}
						WHERE id = ${id} AND visible_at > ${now}`;
			}).pipe(Effect.ignore, Effect.delay(LEASE_MILLIS / 3), Effect.forever);
		const release = (ids: readonly string[]) =>
			Effect.forEach(
				ids,
				(id) =>
					sql`UPDATE space_queue SET visible_at = 0, attempts = attempts - 1 WHERE id = ${id}`,
				{ discard: true },
			).pipe(Effect.ignore);
		const once = Effect.gen(function* () {
			const rows = yield* claim;
			if (rows.length === 0) return yield* idle;
			const unsettled = new Set(rows.map((row) => row.id));
			yield* Effect.forkScoped(renew(unsettled));
			yield* consumeBatch(
				queue,
				jobs,
				rows.map((row) => delivery(row, unsettled)),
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
			// A database hiccup shouldn't end the consumer.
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
