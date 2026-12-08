// `space jobs:failed`, `jobs:retry` and `jobs:forget` on a deployed AWS stage:
// each failed queue is an SQS queue, read with the developer's AWS credentials
// (AWS_PROFILE, SSO, the environment) in AWS_REGION. The deployed App has no
// token or route for it.
import * as Credentials from "@distilled.cloud/aws/Credentials";
import * as Region from "@distilled.cloud/aws/Region";
import * as SQS from "@distilled.cloud/aws/sqs";
import { Effect, Layer, Stream } from "effect";
import { FetchHttpClient, type HttpClient } from "effect/http";
import { QueueError } from "spacefn";
import {
	describeFailed,
	FailedJobs,
	type FailedJobsWhich,
	failedOf,
	retriedJob,
	storedJob,
} from "spacefn/internal/runtime";

/** How long a listed message stays hidden from other reads, in seconds: it isn't deleted. */
const LIST_VISIBILITY = 5;
/** How long a message to retry or forget is held, until it is deleted. */
const TAKE_VISIBILITY = 30;
/** The most messages one receive gives, and how many receives one command makes. */
const BATCH = 10;
const MAX_RECEIVES = 100;

/** A stage's failed queue, with the queue it keeps the given-up Jobs of. */
export interface FailedSqsQueue {
	/** The queue's name in the App, e.g. `emails`. */
	readonly queue: string;
	readonly failedUrl: string;
	/** Undefined when the queue itself is gone. */
	readonly queueUrl: string | undefined;
}

const nameOf = (url: string) => url.slice(url.lastIndexOf("/") + 1);

/**
 * The failed queues among `urls` of the stage whose queue names start with
 * `prefix` (`<stack>-<stage>-`), of `queue` only when given.
 */
export const failedSqsQueuesOf = (
	prefix: string,
	urls: readonly string[],
	queue: string | undefined,
): FailedSqsQueue[] =>
	urls.flatMap((url) => {
		const name = nameOf(url);
		const of = name.startsWith(prefix) ? failedOf(name.slice(prefix.length)) : undefined;
		if (of === undefined || (queue !== undefined && of !== queue)) return [];
		const queueUrl = urls.find((other) => nameOf(other) === prefix + of);
		return [{ queue: of, failedUrl: url, queueUrl }];
	});

type AwsContext = Credentials.Credentials | Region.Region | HttpClient.HttpClient;

const queueError = (queue: string, message: string) => (cause: unknown) =>
	new QueueError({ queue, message, cause });

/** Receives every message there is, each hidden for `visibility` seconds and none deleted. */
const receiveAll = (ref: FailedSqsQueue, visibility: number) =>
	Effect.gen(function* () {
		const seen = new Map<string, SQS.Message>();
		for (let receive = 0; receive < MAX_RECEIVES; receive++) {
			const { Messages } = yield* SQS.receiveMessage({
				QueueUrl: ref.failedUrl,
				MaxNumberOfMessages: BATCH,
				VisibilityTimeout: visibility,
				WaitTimeSeconds: 0,
			}).pipe(Effect.mapError(queueError(ref.queue, "The failed Jobs weren't read")));
			const fresh = (Messages ?? []).filter(
				(message) => message.MessageId && !seen.has(message.MessageId),
			);
			if (fresh.length === 0) break;
			for (const message of fresh) seen.set(message.MessageId!, message);
		}
		return [...seen.values()];
	});

const attributes = (ref: FailedSqsQueue, url: string) =>
	SQS.getQueueAttributes({
		QueueUrl: url,
		AttributeNames: ["QueueArn", "ApproximateNumberOfMessages"],
	}).pipe(
		Effect.map(({ Attributes }) => ({
			arn: Attributes?.QueueArn ?? "",
			count: Number(Attributes?.ApproximateNumberOfMessages ?? 0),
		})),
		Effect.mapError(queueError(ref.queue, "The queue wasn't found")),
	);

/** {@link FailedJobs} on the SQS queues of a deployed stage, whose names start with `prefix`. */
export const awsFailedJobs = (
	prefix: string,
): Layer.Layer<FailedJobs, Layer.Error<ReturnType<typeof Credentials.fromChain>>> =>
	Layer.effect(
		FailedJobs,
		Effect.gen(function* () {
			const context = yield* Effect.context<AwsContext>();
			const found = (queue: string | undefined) =>
				SQS.listQueues.pages({ QueueNamePrefix: prefix }).pipe(
					Stream.runCollect,
					Effect.map((pages) => Array.from(pages).flatMap((page) => page.QueueUrls ?? [])),
					Effect.map((urls) => failedSqsQueuesOf(prefix, urls, queue)),
					Effect.mapError(queueError(queue ?? "*", "The stage's queues weren't listed")),
				);
			/** Deletes the message with `id` once `each` takes it. */
			const takeOne = <R>(
				id: string,
				queue: string | undefined,
				each: (ref: FailedSqsQueue, message: SQS.Message) => Effect.Effect<boolean, QueueError, R>,
			) =>
				Effect.gen(function* () {
					for (const ref of yield* found(queue))
						for (const message of yield* receiveAll(ref, TAKE_VISIBILITY)) {
							if (message.MessageId !== id || !message.ReceiptHandle) continue;
							if (!(yield* each(ref, message))) return 0;
							yield* SQS.deleteMessage({
								QueueUrl: ref.failedUrl,
								ReceiptHandle: message.ReceiptHandle,
							}).pipe(Effect.mapError(queueError(ref.queue, "The Job wasn't deleted")));
							return 1;
						}
					return 0;
				});
			const provided = <A, E>(effect: Effect.Effect<A, E, AwsContext>) =>
				effect.pipe(Effect.provideContext(context));
			return {
				list: (queue) =>
					provided(
						Effect.gen(function* () {
							const jobs = [];
							for (const ref of yield* found(queue))
								for (const message of yield* receiveAll(ref, LIST_VISIBILITY))
									jobs.push(describeFailed(message.MessageId!, ref.queue, message.Body));
							return jobs.sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
						}),
					),
				retry: ({ id, queue }: FailedJobsWhich) =>
					provided(
						id !== undefined
							? takeOne(id, queue, (ref, message) =>
									Effect.gen(function* () {
										const kept = storedJob(message.Body);
										// Not a Job, or its queue is gone: it stays to be read.
										if (!kept || ref.queueUrl === undefined) return false;
										yield* SQS.sendMessage({
											QueueUrl: ref.queueUrl,
											MessageBody: JSON.stringify(retriedJob(kept)),
										}).pipe(Effect.mapError(queueError(ref.queue, "The Job wasn't sent back")));
										return true;
									}),
								)
							: // All of a queue: SQS moves them back itself, in the background.
								Effect.gen(function* () {
									let sent = 0;
									for (const ref of yield* found(queue)) {
										if (ref.queueUrl === undefined) continue;
										const failed = yield* attributes(ref, ref.failedUrl);
										if (failed.count === 0) continue;
										const { arn } = yield* attributes(ref, ref.queueUrl);
										yield* SQS.startMessageMoveTask({
											SourceArn: failed.arn,
											DestinationArn: arn,
										}).pipe(Effect.mapError(queueError(ref.queue, "The Jobs weren't sent back")));
										sent += failed.count;
									}
									return sent;
								}),
					),
				forget: ({ id, queue }: FailedJobsWhich) =>
					provided(
						id !== undefined
							? takeOne(id, queue, () => Effect.succeed(true))
							: Effect.gen(function* () {
									let gone = 0;
									for (const ref of yield* found(queue)) {
										const { count } = yield* attributes(ref, ref.failedUrl);
										yield* SQS.purgeQueue({ QueueUrl: ref.failedUrl }).pipe(
											Effect.mapError(queueError(ref.queue, "The Jobs weren't deleted")),
										);
										gone += count;
									}
									return gone;
								}),
					),
			};
		}),
	).pipe(Layer.provide([Credentials.fromChain(), Region.fromEnv(), FetchHttpClient.layer]));
