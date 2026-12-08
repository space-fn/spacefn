// A queue's `http_pull` consumer, which Alchemy has no Resource for: what lets
// `space jobs:failed` and `jobs:retry` read a failed queue with the Cloudflare
// API. Nothing pulls on its own; messages stay until the queue's retention ends.
import * as CF from "@alchemy.run/cloudflare";
import * as queues from "@distilled.cloud/cloudflare/queues";
import { isResolved } from "alchemy/Diff";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import { Effect, Layer } from "effect";

export interface PullConsumerProps {
	/** The queue it pulls from. */
	readonly queueId: string;
}

export type PullConsumer = Resource<
	"Spacefn.Cloudflare.PullConsumer",
	PullConsumerProps,
	{ consumerId: string; queueId: string; accountId: string },
	never,
	CF.Providers
>;

export const PullConsumer = Resource<PullConsumer>("Spacefn.Cloudflare.PullConsumer");

/** The most Cloudflare allows: a message read this many times without an ack is dropped. */
export const MAX_READS = 100;

/** The queue's `http_pull` consumer, if it has one: a queue has at most one. */
const findPull = (accountId: string, queueId: string) =>
	queues
		.getQueue({ accountId, queueId })
		.pipe(
			Effect.map(
				(queue) =>
					(queue.consumers ?? []).find((consumer) => consumer.type === "http_pull")?.consumerId ??
					undefined,
			),
		);

const PullConsumerProvider = Provider.succeed(PullConsumer, {
	stables: ["accountId"],
	diff: ({ news, output }) =>
		Effect.sync(() =>
			isResolved(news) && output && news.queueId !== output.queueId
				? ({ action: "replace" } as const)
				: undefined,
		),
	read: Effect.fn(function* ({ output }) {
		if (!output) return undefined;
		const consumerId = yield* findPull(output.accountId, output.queueId).pipe(
			Effect.catchTag("QueueNotFound", () => Effect.undefined),
		);
		return consumerId ? { ...output, consumerId } : undefined;
	}),
	reconcile: Effect.fn(function* ({ news }) {
		const { accountId } = yield* yield* CF.CloudflareEnvironment;
		const found = yield* findPull(accountId, news.queueId);
		if (found) return { consumerId: found, queueId: news.queueId, accountId };
		const created = yield* queues.createConsumer({
			accountId,
			queueId: news.queueId,
			type: "http_pull",
			// An unacked pull counts as a try: `space jobs:failed` reads up to this many times.
			settings: { maxRetries: MAX_READS },
		});
		const consumerId = ("consumerId" in created ? created.consumerId : undefined) ?? "";
		return { consumerId, queueId: news.queueId, accountId };
	}),
	delete: Effect.fn(function* ({ output }) {
		yield* queues
			.deleteConsumer({
				accountId: output.accountId,
				queueId: output.queueId,
				consumerId: output.consumerId,
			})
			.pipe(Effect.catchTag(["ConsumerNotFound", "QueueNotFound"], () => Effect.void));
	}),
});

type CloudflareProviders = ReturnType<typeof CF.providers>;
type PullConsumerProviders = typeof PullConsumerProvider;

/** Alchemy's Cloudflare providers, with {@link PullConsumer}'s. */
export const cloudflareProviders = (): Layer.Layer<
	Layer.Success<CloudflareProviders> | Layer.Success<PullConsumerProviders>,
	Layer.Error<CloudflareProviders>,
	Layer.Services<CloudflareProviders>
> => PullConsumerProvider.pipe(Layer.provideMerge(CF.providers()));
