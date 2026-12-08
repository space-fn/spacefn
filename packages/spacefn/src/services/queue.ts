import { Context, Duration, Effect, Layer, Schema } from "effect";

import type { DurationInput } from "../duration.ts";
import {
	INFRA,
	resourceInfo,
	type Resource,
	type ResourceId,
	type ResourceInfo,
} from "../resource.ts";

export class QueueError extends Schema.TaggedError<QueueError>()("QueueError", {
	queue: Schema.String,
	message: Schema.String,
	cause: Schema.optional(Schema.Defect()),
}) {}

export interface QueueSendOptions {
	/** Deliver no sooner than this. */
	readonly delay?: DurationInput;
}

export interface QueueShape {
	/**
	 * Sends `body` to the queue's consumer. The body must be JSON data (strings,
	 * finite numbers, booleans, null, arrays and plain objects of them): it is
	 * stored as JSON on every Platform, so anything else fails here instead of
	 * arriving changed. A `delay` above {@link QueueShape.maxDelay} fails too.
	 */
	readonly send: (
		queue: string,
		body: unknown,
		options?: QueueSendOptions,
	) => Effect.Effect<void, QueueError>;
	/**
	 * The longest the Platform holds a message, in milliseconds: 15 minutes on
	 * SQS, 12 hours on Cloudflare Queues, unset where any delay works. A Job
	 * dispatched with a longer delay is delayed again until it is due.
	 */
	readonly maxDelay?: number | undefined;
}

/** Where `value` isn't JSON data, e.g. `body.sentAt is a Date`; undefined when all of it is. */
const notJson = (value: unknown, path: string): string | undefined => {
	switch (typeof value) {
		case "string":
		case "boolean":
			return undefined;
		case "number":
			return Number.isFinite(value) ? undefined : `${path} is ${value}`;
		case "object": {
			if (value === null) return undefined;
			if (Array.isArray(value)) {
				for (const [i, item] of value.entries()) {
					const found = notJson(item, `${path}[${i}]`);
					if (found) return found;
				}
				return undefined;
			}
			const proto = Object.getPrototypeOf(value);
			if (proto !== Object.prototype && proto !== null)
				return `${path} is a ${(value as object).constructor?.name ?? "class instance"}`;
			for (const [key, item] of Object.entries(value)) {
				// As in JSON, a key without a value is left out.
				if (item === undefined) continue;
				const found = notJson(item, `${path}.${key}`);
				if (found) return found;
			}
			return undefined;
		}
		default:
			return `${path} is ${typeof value === "undefined" ? "undefined" : `a ${typeof value}`}`;
	}
};

/**
 * A message body as the JSON text every Platform stores, so a message reads
 * the same after a runtime upgrade and on another Platform. Fails for what
 * JSON would change or drop: a Date, a Map, a function, a class instance.
 */
export const encodeBody = (queue: string, body: unknown): Effect.Effect<string, QueueError> =>
	Effect.try({
		try: () => {
			const found = notJson(body, "body");
			if (found) throw new Error(found);
			return JSON.stringify(body);
		},
		catch: (cause) =>
			new QueueError({
				queue,
				message: `The message body cannot be serialized as JSON: ${cause instanceof Error ? cause.message : String(cause)}`,
				cause,
			}),
	});

/** The `delay` of a send in milliseconds, 0 without one. Fails above what the Platform holds (`maxDelay`). */
export const delayMillis = (
	queue: string,
	options: QueueSendOptions | undefined,
	maxDelay?: number,
): Effect.Effect<number, QueueError> => {
	if (options?.delay === undefined) return Effect.succeed(0);
	const delay = Duration.toMillis(Duration.fromInputUnsafe(options.delay));
	return maxDelay !== undefined && delay > maxDelay
		? Effect.fail(
				new QueueError({
					queue,
					message: `A delay of ${Duration.format(Duration.millis(delay))} is more than this Platform holds a message (${Duration.format(Duration.millis(maxDelay))}). Dispatch a Job instead: it is delayed again until it is due.`,
				}),
			)
		: Effect.succeed(Math.max(0, delay));
};

export interface QueueInfo<Name extends string = string> extends ResourceInfo<"queue", Name> {
	/** The producer binding, e.g. `QUEUE_EMAILS`. */
	readonly binding: string;
	/** At most this many of the queue's Jobs at once; unset, the Platform's own default. */
	readonly concurrency: number | undefined;
}

/** What `Queue.make` takes besides the name. */
export interface QueueOptions {
	/**
	 * At most this many of the queue's Jobs run at once. Node runs a batch in
	 * parallel up to it; Cloudflare (`max_concurrency`) and AWS
	 * (`maximumConcurrency`, at least 2) cap their consumer and run each batch
	 * one by one. Unset, each Platform keeps its own default. For one at a
	 * time, use a Unique job.
	 */
	readonly concurrency?: number;
}

/** One queue, as an App that lists it sends to it. */
export interface QueueHandle {
	readonly send: (body: unknown, options?: QueueSendOptions) => Effect.Effect<void, QueueError>;
	/** The Platform's longest delay in milliseconds, see {@link QueueShape.maxDelay}. */
	readonly maxDelay?: number | undefined;
}

/**
 * A queue, the **Resource** `Queue.make` declares in `infra/queue.ts`:
 * `yield* Emails.send({ to })`. Its layer is built on the Platform's Queue Capability.
 */
export type QueueResource<Name extends string> = Context.Service<
	ResourceId<`queue:${Name}`>,
	QueueHandle
> &
	Resource<QueueInfo<Name>> & {
		readonly send: (
			body: unknown,
			options?: QueueSendOptions,
		) => Effect.Effect<void, QueueError, ResourceId<`queue:${Name}`>>;
		readonly layer: Layer.Layer<ResourceId<`queue:${Name}`>, never, Queue>;
	};

/** `emails` gives `QUEUE_EMAILS`. */
export const queueBinding = (name: string) =>
	`QUEUE_${name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;

/**
 * The Queue Capability: Cloudflare Queues on Cloudflare, SQS on AWS, a table
 * consumed by the queue process on Node. Apps send through a queue Resource, `Queue.make`.
 */
export class Queue extends Context.Service<Queue, QueueShape>()("spacefn/Queue") {
	/**
	 * Declares a queue, in `infra/queue.ts`. The name is lowercase letters,
	 * digits and `-`, and doesn't end in `-failed`: that is where a queue's
	 * given-up Jobs are kept.
	 *
	 * ```ts
	 * export const Emails = Queue.make("emails", { concurrency: 5 });
	 * ```
	 */
	static readonly make = <const Name extends string>(
		name: Name,
		options: QueueOptions = {},
	): QueueResource<Name> => {
		if (!/^[a-z0-9][a-z0-9-]*$/.test(name))
			throw new Error(`Queue name ${JSON.stringify(name)}: use lowercase letters, digits and -`);
		if (name.endsWith("-failed"))
			throw new Error(
				`Queue name ${JSON.stringify(name)}: a name ending in -failed is where the given-up Jobs of the queue ${JSON.stringify(name.slice(0, -"-failed".length))} are kept`,
			);
		const { concurrency } = options;
		if (concurrency !== undefined && (!Number.isInteger(concurrency) || concurrency < 1))
			throw new Error(
				`Queue ${JSON.stringify(name)}: concurrency must be a whole number of at least 1, got ${concurrency}`,
			);
		const service = Context.Service<ResourceId<`queue:${Name}`>, QueueHandle>(
			`spacefn/queue/${name}`,
		);
		return Object.assign(service, {
			[INFRA]: resourceInfo("queue", name, { binding: queueBinding(name), concurrency }),
			send: (body: unknown, options?: QueueSendOptions) =>
				service.use((queue) => queue.send(body, options)),
			layer: Layer.effect(
				service,
				Effect.gen(function* () {
					const queue = yield* Queue;
					return {
						send: (body: unknown, options?: QueueSendOptions) => queue.send(name, body, options),
						maxDelay: queue.maxDelay,
					};
				}),
			),
		});
	};

	/** Records sent messages in {@link QueueInbox} instead of delivering them. */
	static readonly memory: Layer.Layer<Queue | QueueInbox> = Layer.effectContext(
		Effect.sync(() => {
			const sent: SentMessage[] = [];
			const queue: QueueShape = {
				send: (name, body, options) =>
					Effect.map(
						encodeBody(name, body),
						(json) =>
							void sent.push({ queue: name, body: JSON.parse(json), delay: options?.delay }),
					),
			};
			const inbox: QueueInboxShape = {
				messages: Effect.sync(() => [...sent]),
				take: (name) =>
					Effect.sync(() => {
						const taken = sent.filter((m) => m.queue === name);
						sent.splice(0, sent.length, ...sent.filter((m) => m.queue !== name));
						return taken.map((m) => m.body);
					}),
			};
			return Context.make(Queue, queue).pipe(Context.add(QueueInbox, inbox));
		}),
	);
}

export interface SentMessage {
	readonly queue: string;
	readonly body: unknown;
	readonly delay: DurationInput | undefined;
}

export interface QueueInboxShape {
	/** Every message sent so far, oldest first. */
	readonly messages: Effect.Effect<ReadonlyArray<SentMessage>>;
	/** Removes and returns the bodies sent to `queue`. */
	readonly take: (queue: string) => Effect.Effect<ReadonlyArray<unknown>>;
}

/** What `Queue.memory` recorded, for assertions in tests. */
export class QueueInbox extends Context.Service<QueueInbox, QueueInboxShape>()(
	"spacefn/QueueInbox",
) {}
