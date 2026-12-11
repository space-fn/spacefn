import { Clock, Config, Context, Effect, Layer, Option } from "effect";
import type { SqlError } from "effect/sql";
import { QueueError } from "spacefn";
import {
	describeFailed,
	FailedJobs,
	failedOf,
	failedQueue,
	postgresFromConfig,
	retriedJob,
	storedJob,
	type FailedJobsWhich,
} from "spacefn/internal/runtime";

import { QueueStore } from "./queue-store.ts";

interface Row {
	readonly id: string;
	/** The queue it failed on, e.g. `emails`. */
	readonly queue: string;
	readonly body: string | undefined;
}

export interface FailedStoreShape {
	/** Keeps a Job given up on `queue`, as JSON text. */
	readonly keep: (queue: string, body: string, at: number) => Effect.Effect<void, unknown>;
	readonly rows: (which: FailedJobsWhich) => Effect.Effect<readonly Row[], unknown>;
	/** Deletes the row. True when it was there. */
	readonly remove: (id: string) => Effect.Effect<boolean, unknown>;
}

/**
 * The given-up Jobs in Postgres (the `space_failed_jobs` table of the database at
 * `DATABASE_URL`), as Laravel keeps `failed_jobs`. Without it they stay on the
 * Queue's own failed queues.
 */
export class FailedStore extends Context.Service<FailedStore, FailedStoreShape>()(
	"spacefn/bun/FailedStore",
) {
	static readonly postgres: Layer.Layer<FailedStore, SqlError.SqlError | Config.ConfigError> =
		Layer.effect(
			FailedStore,
			Effect.gen(function* () {
				const { sql } = yield* postgresFromConfig(
					"DATABASE",
					{ maxConnections: 2 },
					"DATABASE_URL",
				);
				yield* sql`
					CREATE TABLE IF NOT EXISTS space_failed_jobs (
						id TEXT PRIMARY KEY, queue TEXT NOT NULL, body TEXT NOT NULL, failed_at BIGINT NOT NULL
					)`;
				return {
					keep: (queue, body, at) =>
						sql`
							INSERT INTO space_failed_jobs (id, queue, body, failed_at)
							VALUES (${crypto.randomUUID()}, ${queue}, ${body}, ${at})`,
					rows: (which) =>
						which.id !== undefined
							? sql<Row>`SELECT id, queue, body FROM space_failed_jobs WHERE id = ${which.id}`
							: which.queue !== undefined
								? sql<Row>`
									SELECT id, queue, body FROM space_failed_jobs
									WHERE queue = ${which.queue} ORDER BY failed_at, id`
								: sql<Row>`SELECT id, queue, body FROM space_failed_jobs ORDER BY failed_at, id`,
					remove: (id) =>
						Effect.map(
							sql`DELETE FROM space_failed_jobs WHERE id = ${id} RETURNING id`,
							(gone) => gone.length > 0,
						),
				};
			}),
		);

	/** {@link FailedStore.postgres} when `DATABASE_URL` is set; nothing otherwise. */
	static readonly fromConfig: Layer.Layer<never, SqlError.SqlError | Config.ConfigError> =
		Layer.unwrap(
			Effect.map(Config.option(Config.String("DATABASE_URL")), (url) =>
				Option.isSome(url) && url.value !== ""
					? (FailedStore.postgres as Layer.Layer<never, SqlError.SqlError | Config.ConfigError>)
					: Layer.empty,
			),
		);
}

/** The failed queues of the {@link QueueStore} as a {@link FailedStore}, rows keyed by message id. */
const storeFailed = (store: QueueStore["Service"]): Omit<FailedStoreShape, "keep"> => {
	const all = Effect.gen(function* () {
		const rows: Row[] = [];
		const sent = new Map<string, number>();
		for (const failed of yield* store.queues) {
			const queue = failedOf(failed);
			if (queue === undefined) continue;
			for (const message of yield* store.messages(failed)) {
				rows.push({ id: message.id, queue, body: message.body });
				sent.set(message.id, message.sentAt);
			}
		}
		return rows.sort((a, b) => sent.get(a.id)! - sent.get(b.id)!);
	});
	return {
		rows: (which) =>
			which.queue !== undefined && which.id === undefined
				? Effect.map(store.messages(failedQueue(which.queue)), (messages) =>
						messages.map((message) => ({
							id: message.id,
							queue: which.queue!,
							body: message.body,
						})),
					)
				: Effect.map(all, (rows) =>
						rows.filter((row) => which.id === undefined || row.id === which.id),
					),
		remove: (id) =>
			Effect.gen(function* () {
				for (const failed of yield* store.queues)
					if (failedOf(failed) !== undefined && (yield* store.remove(failed, id))) return true;
				return false;
			}),
	};
};

/**
 * {@link FailedJobs} on the Bun Platform: in Postgres with a {@link FailedStore},
 * else on the failed queues of the {@link QueueStore}. A Job retried goes back
 * on the store, to run from its first try.
 */
export const failedJobsLayer: Layer.Layer<FailedJobs, never, QueueStore> = Layer.effect(
	FailedJobs,
	Effect.gen(function* () {
		const store = yield* QueueStore;
		const kept = yield* Effect.serviceOption(FailedStore);
		const failed = Option.isSome(kept) ? kept.value : storeFailed(store);
		const stored = (message: string, queue: string | undefined) => (cause: unknown) =>
			new QueueError({ queue: queue ?? "*", message, cause });
		const rows = (which: FailedJobsWhich) =>
			Effect.mapError(failed.rows(which), stored("The failed Jobs weren't read", which.queue));
		return {
			list: (queue) =>
				Effect.map(rows({ queue }), (found) =>
					found.map((row) => describeFailed(row.id, row.queue, row.body)),
				),
			retry: (which) =>
				Effect.gen(function* () {
					const now = yield* Clock.currentTimeMillis;
					let sent = 0;
					for (const row of yield* rows(which)) {
						const job = storedJob(row.body);
						// Not a Job: its queue would only drop it, so it stays to be read.
						if (!job) continue;
						// Sent before it is taken off, so a failure in between repeats it rather than loses it.
						yield* store
							.send(row.queue, JSON.stringify(retriedJob(job)), now, now, row.id)
							.pipe(Effect.mapError(stored("The Job wasn't sent back", row.queue)));
						yield* Effect.mapError(
							failed.remove(row.id),
							stored("The Job wasn't sent back", row.queue),
						);
						sent++;
					}
					return sent;
				}),
			forget: (which) =>
				Effect.gen(function* () {
					let gone = 0;
					for (const row of yield* rows(which))
						if (
							yield* Effect.mapError(
								failed.remove(row.id),
								stored("The Job wasn't deleted", row.queue),
							)
						)
							gone++;
					return gone;
				}),
		};
	}),
);
