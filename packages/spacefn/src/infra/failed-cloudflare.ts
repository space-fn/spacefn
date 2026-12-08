// `space jobs:failed`, `jobs:retry` and `jobs:forget` on a deployed Cloudflare stage: each
// failed queue is read through its `http_pull` consumer, with the
// developer's `alchemy login`. The deployed App has no token or route for it.
import * as CF from "@alchemy.run/cloudflare";
import * as queues from "@distilled.cloud/cloudflare/queues";
import { AuthProvidersLive } from "alchemy/Auth";
import { Effect, Layer, Stream } from "effect";
import { SecureRandom } from "effect/crypto";
import { FetchHttpClient } from "effect/http";
import { QueueError } from "spacefn";
import {
	describeFailed,
	FailedJobs,
	type FailedJobsWhich,
	failedOf,
	retriedJob,
	storedJob,
} from "spacefn/internal/runtime";

/** How long a listed message stays hidden from other reads: it is left unacked, to stay. */
const LIST_LEASE_MS = 5_000;
/** How long a message to retry or forget is held, until it is acked. */
const TAKE_LEASE_MS = 60_000;
/** The most messages one pull gives, and how many pulls one command makes. */
const BATCH = 100;
const MAX_PULLS = 10;

export interface QueueRef {
	readonly queueId: string;
	readonly queueName: string;
}

/** A stage's failed queue, with the queue it keeps the given-up Jobs of. */
export interface FailedQueueRef {
	/** The queue's name in the App, e.g. `emails`. */
	readonly queue: string;
	readonly failedId: string;
	/** Undefined when the queue itself is gone. */
	readonly queueId: string | undefined;
}

/**
 * The failed queues of the stage whose queue names start with `prefix`
 * (`<stack>-<stage>-`), of `queue` only when given.
 */
export const failedQueuesOf = (
	prefix: string,
	all: readonly QueueRef[],
	queue: string | undefined,
): FailedQueueRef[] =>
	all.flatMap((ref) => {
		const of = ref.queueName.startsWith(prefix)
			? failedOf(ref.queueName.slice(prefix.length))
			: undefined;
		if (of === undefined || (queue !== undefined && of !== queue)) return [];
		const main = all.find((other) => other.queueName === prefix + of);
		return [{ queue: of, failedId: ref.queueId, queueId: main?.queueId }];
	});

const queueError = (queue: string, message: string) => (cause: unknown) =>
	new QueueError({ queue, message, cause });

const stageQueues = (accountId: string) =>
	queues.listQueues.items({ accountId }).pipe(
		Stream.runCollect,
		Effect.map((items) =>
			Array.from(items).flatMap((item) =>
				item.queueId && item.queueName
					? [{ queueId: item.queueId, queueName: item.queueName }]
					: [],
			),
		),
		Effect.mapError(queueError("*", "The stage's queues weren't listed")),
	);

/** Pulls every message there is, each leased for `lease` milliseconds and none acked. */
const pullAll = (accountId: string, ref: FailedQueueRef, lease: number) =>
	Effect.gen(function* () {
		const seen = new Map<string, queues.MessagesPullResponseMessagesItem>();
		for (let pull = 0; pull < MAX_PULLS; pull++) {
			const { messages } = yield* queues
				.pullMessage({
					accountId,
					queueId: ref.failedId,
					batchSize: BATCH,
					visibilityTimeoutMs: lease,
				})
				.pipe(Effect.mapError(queueError(ref.queue, "The failed Jobs weren't read")));
			const fresh = (messages ?? []).filter((message) => message.id && !seen.has(message.id));
			if (fresh.length === 0) break;
			for (const message of fresh) seen.set(message.id!, message);
		}
		return [...seen.values()];
	});

/** {@link FailedJobs} on the queues of a deployed stage, whose names start with `prefix`. */
export const cloudflareFailedJobs = (prefix: string) =>
	Layer.effect(
		FailedJobs,
		Effect.gen(function* () {
			const context = yield* Effect.context<
				CF.CloudflareEnvironment | queues.CloudflareOpContext
			>();
			const { accountId } = yield* yield* CF.CloudflareEnvironment;
			const found = (queue: string | undefined) =>
				Effect.map(stageQueues(accountId), (all) => failedQueuesOf(prefix, all, queue));
			/** Acks the messages `which` names that `each` takes, so they are gone for good. */
			const take = <R>(
				{ id, queue }: FailedJobsWhich,
				failure: string,
				each: (
					ref: FailedQueueRef,
					message: queues.MessagesPullResponseMessagesItem,
				) => Effect.Effect<boolean, QueueError, R>,
			) =>
				Effect.gen(function* () {
					let taken = 0;
					for (const ref of yield* found(queue)) {
						const acks: { leaseId: string }[] = [];
						for (const message of yield* pullAll(accountId, ref, TAKE_LEASE_MS)) {
							if (id !== undefined && message.id !== id) continue;
							if (message.leaseId && (yield* each(ref, message)))
								acks.push({ leaseId: message.leaseId });
						}
						if (acks.length > 0)
							yield* queues
								.ackMessage({ accountId, queueId: ref.failedId, acks })
								.pipe(Effect.mapError(queueError(ref.queue, failure)));
						taken += acks.length;
					}
					return taken;
				});
			return {
				list: (queue) =>
					Effect.gen(function* () {
						const jobs = [];
						for (const ref of yield* found(queue))
							for (const message of yield* pullAll(accountId, ref, LIST_LEASE_MS))
								jobs.push(describeFailed(message.id!, ref.queue, message.body));
						return jobs.sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
					}).pipe(Effect.provideContext(context)),
				retry: (which) =>
					take(which, "The Jobs sent back weren't taken off the failed queue", (ref, message) =>
						Effect.gen(function* () {
							const kept = storedJob(message.body);
							// Not a Job, or its queue is gone: it stays to be read.
							if (!kept || ref.queueId === undefined) return false;
							yield* queues
								.pushMessage({
									accountId,
									queueId: ref.queueId,
									body: retriedJob(kept),
									contentType: "json",
								})
								.pipe(Effect.mapError(queueError(ref.queue, "The Job wasn't sent back")));
							return true;
						}),
					).pipe(Effect.provideContext(context)),
				forget: (which) =>
					take(which, "The Jobs weren't deleted", () => Effect.succeed(true)).pipe(
						Effect.provideContext(context),
					),
			};
		}),
	).pipe(
		Layer.provide(CF.CloudflareApiLive()),
		Layer.provide([AuthProvidersLive, FetchHttpClient.layer, SecureRandom.layerWebCrypto]),
	);
