import { Cause, Context, Effect, Exit, Option, Predicate, Schema } from "effect";

import type { ModelRef } from "../db/model/ref.ts";
import { Bus, eventTopic } from "../services/bus.ts";
import type { QueueError } from "../services/queue.ts";
import { keyedEventTopic, type TopicKey } from "./event-topic.ts";
import {
	isJob,
	JobTypeId,
	payloadCodec,
	type DispatchOptions,
	type JobInfo,
	type Payload,
	type PayloadFields,
} from "./job.ts";

export class ListenerError extends Schema.TaggedError<ListenerError>()("ListenerError", {
	event: Schema.String,
	message: Schema.String,
	cause: Schema.optional(Schema.Defect()),
}) {}

const EventTypeId = "~spacefn/Event";

/** What a key of an Event's `topic` field may be: its value, or for a row, its primary key too. */
type KeyOf<F extends PayloadFields, K extends keyof F> = [K] extends [never]
	? never
	: Payload<F>[K & keyof Payload<F>] | (F[K] extends ModelRef ? string | number : never);

/** An Event's options, beside its fields. */
export interface EventOptions<K> {
	/**
	 * The field each dispatch is also published under, for live Queries that
	 * watch one value of it: `Event.topic(IssuesChanged, workspace)`.
	 */
	readonly topic?: K;
}

/** An Event class, from `Event.Class`. */
export interface EventClass<Self, F extends PayloadFields, K extends keyof F = never> {
	new (payload: Payload<F>): Payload<F>;
	readonly [EventTypeId]: {
		readonly tag: string;
		readonly fields: F;
		readonly topic: string | undefined;
	};
	readonly tag: string;
	/** For `Event.topic`: the key its `topic` field takes. */
	readonly "~spacefn/topicKey"?: KeyOf<F, K>;
	/**
	 * Tells the Event's listeners, from the App's `listen`: plain ones run now,
	 * in order; Jobs are queued. Fails with the listeners' failures after all
	 * have run. A payload that doesn't fit the Event's fields is a defect, and
	 * no listener runs.
	 */
	dispatch(payload: Payload<F>): Effect.Effect<void, ListenerError>;
	/**
	 * Wires the Event to its listeners, for the `listen` of an App's
	 * `entry.ts`. A Job listener is queued with the Event's payload; any other
	 * runs inline.
	 *
	 * ```ts
	 * listen: [ShopCreated.listen([SendWelcome, (event) => Effect.log(event.shop.name)])],
	 * ```
	 */
	listen<
		const L extends readonly (
			| JobListener<Payload<F>, any>
			| InlineListener<Payload<F>, any, any>
		)[],
	>(
		listeners: L,
	): Listening<ListenerRequirements<L[number]>>;
	readonly "~spacefn/self"?: Self;
}

export type AnyEvent = EventClass<any, any, any>;

/** A listener that runs inline: an Effect, or a function of the Event. */
export type InlineListener<P, E = unknown, R = unknown> =
	| Effect.Effect<void, E, R>
	| ((event: P) => Effect.Effect<void, E, R>);

/** A Job as a listener: it is dispatched with the Event's payload, so it must take it. */
export interface JobListener<P, R = unknown> {
	readonly [JobTypeId]: JobInfo;
	readonly dispatch: (payload: P, options?: DispatchOptions) => Effect.Effect<void, QueueError, R>;
}

type ListenerRequirements<L> =
	L extends JobListener<any, infer R>
		? R
		: L extends Effect.Effect<void, any, infer R>
			? R
			: L extends (event: any) => Effect.Effect<void, any, infer R>
				? R
				: never;

const ListeningTypeId = "~spacefn/Listening";

/** An Event and its listeners, for the `listen` of an App's `entry.ts`. */
export interface Listening<R = any> {
	readonly [ListeningTypeId]: { readonly event: string; readonly listeners: readonly unknown[] };
	readonly "~spacefn/requires"?: (_: never) => R;
}

export type ListeningRequirements<L> = L extends Listening<infer R> ? R : never;

/** The listeners of each Event, by tag: what the entry's `listen` gives. */
export const EventListeners = Context.Reference<ReadonlyMap<string, readonly unknown[]>>(
	"spacefn/EventListeners",
	{ defaultValue: () => new Map() },
);

/** Groups the entry's `listen` by Event. */
export const listenersByEvent = (
	listening: readonly Listening[],
): ReadonlyMap<string, readonly unknown[]> => {
	const map = new Map<string, unknown[]>();
	for (const entry of listening) {
		const { event, listeners } = entry[ListeningTypeId];
		map.set(event, [...(map.get(event) ?? []), ...listeners]);
	}
	return map;
};

const runListener = (listener: unknown, event: object): Effect.Effect<void, unknown> => {
	if (isJob(listener))
		return (listener as JobListener<object>).dispatch(event) as Effect.Effect<void, unknown>;
	if (Effect.isEffect(listener)) return listener as Effect.Effect<void, unknown>;
	return (listener as (event: object) => Effect.Effect<void, unknown>)(event);
};

/**
 * Declares an Event: something that happened, which the App's `listen`
 * reacts to. Its fields are Schemas and `Model.ref(...)`s, as a Job's are.
 *
 * ```ts
 * export class ShopCreated extends Event.Class<ShopCreated>("ShopCreated")({
 *   shop: Model.ref(Shop),
 * }) {}
 *
 * yield* ShopCreated.dispatch({ shop });
 * ```
 *
 * With `{ topic: "shop" }`, each dispatch is also published for its shop, so
 * a live Query can watch one: `refreshOn: ({ payload }) => [Event.topic(ShopCreated, payload.shop)]`.
 */
export const Class =
	<Self = never>(tag: string) =>
	<const F extends PayloadFields, K extends keyof F & string = never>(
		fields: F,
		options?: EventOptions<K>,
	): EventClass<Self, F, K> => {
		const { encode } = payloadCodec(fields);
		const topicField = options?.topic;
		if (topicField !== undefined && !(topicField in fields))
			throw new Error(`Event ${tag}: its topic, ${topicField}, isn't one of its fields`);
		class Event {
			static readonly [EventTypeId] = { tag, fields, topic: topicField };
			static readonly tag = tag;
			static listen(listeners: readonly unknown[]): Listening {
				return { [ListeningTypeId]: { event: tag, listeners } };
			}
			static dispatch(payload: object) {
				return Effect.gen(function* () {
					// Checked here, or an inline listener gets what its types say it can't.
					yield* encode(payload).pipe(
						Effect.mapError(
							(cause) => new Error(`Event ${tag}: the payload doesn't fit its fields`, { cause }),
						),
						Effect.orDie,
					);
					const listeners = (yield* EventListeners).get(tag) ?? [];
					const event = new Event(payload);
					const failures: Cause.Cause<unknown>[] = [];
					for (const listener of listeners) {
						const exit = yield* Effect.exit(runListener(listener, event));
						if (Exit.isFailure(exit)) failures.push(exit.cause);
					}
					// Live Queries with this Event in their `refreshOn` run again; a lost notice only delays them.
					const bus = yield* Effect.serviceOption(Bus);
					if (Option.isSome(bus)) {
						const topics = [eventTopic(tag)];
						if (topicField !== undefined)
							topics.push(keyedEventTopic(tag, (payload as Record<string, TopicKey>)[topicField]!));
						yield* Effect.forEach(topics, (topic) => bus.value.publish(topic, ""), {
							discard: true,
						}).pipe(
							Effect.catchCause((cause) =>
								Effect.logWarning(`${tag}: live Queries not told`, cause),
							),
						);
					}
					if (failures.length > 0)
						return yield* new ListenerError({
							event: tag,
							message: `${failures.length} listener(s) of ${tag} failed`,
							cause: Cause.squash(failures.reduce(Cause.combine)),
						});
				}).pipe(Effect.withSpan(`Event ${tag}`, { attributes: { "event.name": tag } }));
			}
			constructor(payload: object) {
				Object.assign(this, payload);
			}
		}
		Object.defineProperty(Event, "name", { value: tag });
		return Event as unknown as EventClass<Self, F>;
	};

export const isEvent = (value: unknown): value is AnyEvent =>
	Predicate.hasProperty(value, EventTypeId);
