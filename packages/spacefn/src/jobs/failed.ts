import { Context, type Effect } from "effect";

import type { QueueError } from "../services/queue.ts";
import { failedQueue } from "./job.ts";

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
	readonly retry: (which: FailedJobsWhich) => Effect.Effect<number, QueueError>;
	/** Deletes given-up Jobs for good: the one with `id`, or all of `queue`. Gives how many. */
	readonly forget: (which: FailedJobsWhich) => Effect.Effect<number, QueueError>;
}

/** Which given-up Jobs `retry` and `forget` take: the one with `id`, or all of `queue`, or all. */
export interface FailedJobsWhich {
	readonly id?: string | undefined;
	readonly queue?: string | undefined;
}

/**
 * Reads, retries and forgets the given-up Jobs, for `space jobs:failed`,
 * `jobs:retry` and `jobs:forget`. The Node Platform has it on its state
 * database; the CLI has its own for a deployed Cloudflare or AWS stage.
 */
export class FailedJobs extends Context.Service<FailedJobs, FailedJobsShape>()(
	"spacefn/FailedJobs",
) {}

const FAILED = failedQueue("");

/** The Job a failed queue's message keeps, or undefined for a body that isn't JSON data of one. */
export const storedJob = (body: unknown): Record<string, unknown> | undefined => {
	try {
		const parsed: unknown = typeof body === "string" ? JSON.parse(body) : undefined;
		return typeof parsed === "object" && parsed !== null
			? (parsed as Record<string, unknown>)
			: undefined;
	} catch {
		return undefined;
	}
};

/** The Job to send back to its queue: the stored one without why it failed. */
export const retriedJob = (stored: Record<string, unknown>): Record<string, unknown> => {
	const { failed: _, ...job } = stored;
	return job;
};

/** The queue a failed queue keeps the given-up Jobs of: `emails` for `emails-failed`. */
export const failedOf = (failed: string): string | undefined =>
	failed.endsWith(FAILED) ? failed.slice(0, -FAILED.length) : undefined;

const text = (value: unknown) => (typeof value === "string" ? value : undefined);
const count = (value: unknown) => (typeof value === "number" ? value : undefined);

/** The {@link FailedJob} of message `id` on the failed queue of `queue`. */
export const describeFailed = (id: string, queue: string, body: unknown): FailedJob => {
	const stored = storedJob(body);
	const failed = (stored?.failed ?? {}) as Record<string, unknown>;
	return {
		id,
		queue,
		job: text(stored?.job) ?? "(not a Job)",
		at: count(failed.at),
		attempts: count(failed.attempts),
		why: text(failed.why),
		error: text(failed.error),
	};
};
