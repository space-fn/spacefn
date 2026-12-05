import { Context, type Duration, Effect, Layer, Schema } from "effect";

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
	readonly delay?: Duration.Input;
}

export interface QueueShape {
	/** Sends `body` to the queue's consumer. The body must survive structured cloning. */
	readonly send: (
		queue: string,
		body: unknown,
		options?: QueueSendOptions,
	) => Effect.Effect<void, QueueError>;
}

export interface QueueInfo<Name extends string = string> extends ResourceInfo<"queue", Name> {
	/** The producer binding, e.g. `QUEUE_EMAILS`. */
	readonly binding: string;
}

/** One queue, as an App that lists it sends to it. */
export interface QueueHandle {
	readonly send: (body: unknown, options?: QueueSendOptions) => Effect.Effect<void, QueueError>;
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
 * The Queue Capability: Cloudflare Queues on Cloudflare, a table consumed by
 * the queue process on Node. Apps send through a queue Resource, `Queue.make`.
 */
export class Queue extends Context.Service<Queue, QueueShape>()("spacefn/Queue") {
	/**
	 * Declares a queue, in `infra/queue.ts`. The name is lowercase letters,
	 * digits and `-`.
	 *
	 * ```ts
	 * export const Emails = Queue.make("emails");
	 * ```
	 */
	static readonly make = <const Name extends string>(name: Name): QueueResource<Name> => {
		if (!/^[a-z0-9][a-z0-9-]*$/.test(name))
			throw new Error(`Queue name ${JSON.stringify(name)}: use lowercase letters, digits and -`);
		const service = Context.Service<ResourceId<`queue:${Name}`>, QueueHandle>(
			`spacefn/queue/${name}`,
		);
		return Object.assign(service, {
			[INFRA]: resourceInfo("queue", name, { binding: queueBinding(name) }),
			send: (body: unknown, options?: QueueSendOptions) =>
				service.use((queue) => queue.send(body, options)),
			layer: Layer.effect(
				service,
				Effect.gen(function* () {
					const queue = yield* Queue;
					return {
						send: (body: unknown, options?: QueueSendOptions) => queue.send(name, body, options),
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
					Effect.try({
						try: () =>
							void sent.push({ queue: name, body: structuredClone(body), delay: options?.delay }),
						catch: (cause) =>
							new QueueError({
								queue: name,
								message: "The message body cannot be serialized",
								cause,
							}),
					}),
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
	readonly delay: Duration.Input | undefined;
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
