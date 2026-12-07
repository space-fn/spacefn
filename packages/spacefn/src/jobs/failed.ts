import { Context, type Effect } from "effect";

import type { QueueError } from "../services/queue.ts";

/** A Job that was given up, as its failed queue keeps it. */
export interface FailedJob {
	/** The message's id, which `retry` takes. */
	readonly id: string;
	/** The queue it failed on, e.g. `emails`. */
	readonly queue: string;
	readonly job: string;
	/** When it was given up (epoch milliseconds), after how many tries, and why. */
	readonly at: number | undefined;
	readonly attempts: number | undefined;
	readonly why: string | undefined;
	readonly error: string | undefined;
}

export interface FailedJobsShape {
	/** The given-up Jobs of `queue`, or of every queue, oldest first. */
	readonly list: (queue?: string) => Effect.Effect<readonly FailedJob[], QueueError>;
	/**
	 * Sends given-up Jobs back to their queue, to run from their first try
	 * again: the one with `id`, or all of `queue`, or all. Gives how many.
	 */
	readonly retry: (which: {
		readonly id?: string | undefined;
		readonly queue?: string | undefined;
	}) => Effect.Effect<number, QueueError>;
}

/**
 * Reads and retries the given-up Jobs, for `space jobs:failed` and
 * `jobs:retry`. Only the Node Platform has it: its failed queues are rows of
 * the state database. On Cloudflare and AWS they are queues of the Platform.
 */
export class FailedJobs extends Context.Service<FailedJobs, FailedJobsShape>()(
	"spacefn/FailedJobs",
) {}
