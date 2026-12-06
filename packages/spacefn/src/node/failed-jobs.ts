import { Clock, Effect, Layer } from "effect";
import { QueueError } from "spacefn";
import { FailedJobs, failedQueue, type FailedJob } from "spacefn/internal/runtime";

import { SpaceState } from "./state.ts";

interface Row {
	readonly id: string;
	readonly queue: string;
	readonly body: unknown;
}

const FAILED = failedQueue("");

/** The stored Job, or undefined for a body that isn't JSON data of one. */
const envelopeOf = (row: Row): Record<string, unknown> | undefined => {
	try {
		const body: unknown = typeof row.body === "string" ? JSON.parse(row.body) : undefined;
		return typeof body === "object" && body !== null
			? (body as Record<string, unknown>)
			: undefined;
	} catch {
		return undefined;
	}
};

const text = (value: unknown) => (typeof value === "string" ? value : undefined);
const count = (value: unknown) => (typeof value === "number" ? value : undefined);

const described = (row: Row): FailedJob => {
	const envelope = envelopeOf(row);
	const failed = (envelope?.failed ?? {}) as Record<string, unknown>;
	return {
		id: row.id,
		queue: row.queue.slice(0, -FAILED.length),
		job: text(envelope?.job) ?? "(not a Job)",
		at: count(failed.at),
		attempts: count(failed.attempts),
		why: text(failed.why),
		error: text(failed.error),
	};
};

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
				Effect.map((found) => found.filter((row) => row.queue.endsWith(FAILED))),
				Effect.mapError(stored("The failed Jobs weren't read", which.queue)),
			);
		return {
			list: (queue) => Effect.map(rows({ queue }), (found) => found.map(described)),
			retry: (which) =>
				Effect.gen(function* () {
					const now = yield* Clock.currentTimeMillis;
					let sent = 0;
					for (const row of yield* rows(which)) {
						const envelope = envelopeOf(row);
						// Not a Job: its queue would only drop it, so it stays to be read.
						if (!envelope) continue;
						const { failed: _, ...job } = envelope;
						const back = yield* sql<{ id: string }>`
							UPDATE space_queue
							SET queue = ${row.queue.slice(0, -FAILED.length)}, body = ${JSON.stringify(job)},
								attempts = 0, visible_at = ${now}
							WHERE id = ${row.id} AND queue = ${row.queue}
							RETURNING id`.pipe(Effect.mapError(stored("The Job wasn't sent back", row.queue)));
						sent += back.length;
					}
					return sent;
				}),
		};
	}),
);
