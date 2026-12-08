import { Clock, Effect, Layer } from "effect";
import { QueueError } from "spacefn";
import {
	describeFailed,
	FailedJobs,
	failedOf,
	failedQueue,
	retriedJob,
	storedJob,
} from "spacefn/internal/runtime";

import { SpaceState } from "./state.ts";

interface Row {
	readonly id: string;
	readonly queue: string;
	readonly body: unknown;
}

/** {@link FailedJobs} on the state database, where a failed queue is rows of `space_queue`. */
export const failedJobsLayer: Layer.Layer<FailedJobs, never, SpaceState> = Layer.effect(
	FailedJobs,
	Effect.gen(function* () {
		const sql = yield* SpaceState;
		const stored = (message: string, queue: string | undefined) => (cause: unknown) =>
			new QueueError({ queue: queue ?? "*", message, cause });
		const rows = (which: {
			readonly id?: string | undefined;
			readonly queue?: string | undefined;
		}) =>
			(which.id !== undefined
				? sql<Row>`SELECT id, queue, body FROM space_queue WHERE id = ${which.id}`
				: which.queue !== undefined
					? sql<Row>`
						SELECT id, queue, body FROM space_queue
						WHERE queue = ${failedQueue(which.queue)} ORDER BY sent_at`
					: sql<Row>`SELECT id, queue, body FROM space_queue ORDER BY sent_at`
			).pipe(
				Effect.map((found) => found.filter((row) => failedOf(row.queue) !== undefined)),
				Effect.mapError(stored("The failed Jobs weren't read", which.queue)),
			);
		return {
			list: (queue) =>
				Effect.map(rows({ queue }), (found) =>
					found.map((row) => describeFailed(row.id, failedOf(row.queue)!, row.body)),
				),
			retry: (which) =>
				Effect.gen(function* () {
					const now = yield* Clock.currentTimeMillis;
					let sent = 0;
					for (const row of yield* rows(which)) {
						const kept = storedJob(row.body);
						// Not a Job: its queue would only drop it, so it stays to be read.
						if (!kept) continue;
						const job = retriedJob(kept);
						const back = yield* sql<{ id: string }>`
							UPDATE space_queue
							SET queue = ${failedOf(row.queue)!}, body = ${JSON.stringify(job)},
								attempts = 0, visible_at = ${now}
							WHERE id = ${row.id} AND queue = ${row.queue}
							RETURNING id`.pipe(Effect.mapError(stored("The Job wasn't sent back", row.queue)));
						sent += back.length;
					}
					return sent;
				}),
			forget: (which) =>
				Effect.gen(function* () {
					let gone = 0;
					for (const row of yield* rows(which)) {
						const deleted = yield* sql<{ id: string }>`
							DELETE FROM space_queue WHERE id = ${row.id} AND queue = ${row.queue}
							RETURNING id`.pipe(Effect.mapError(stored("The Job wasn't deleted", row.queue)));
						gone += deleted.length;
					}
					return gone;
				}),
		};
	}),
);
