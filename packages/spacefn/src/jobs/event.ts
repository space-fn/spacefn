import { Cause, Context, Effect, Exit, Option, Predicate, Schema } from "effect";

import { Bus, eventTopic } from "../services/bus.ts";
import type { QueueError } from "../services/queue.ts";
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

/** An Event class, from `Event.Class`. */
export interface EventClass<Self, F extends PayloadFields> {
	new (payload: Payload<F>): Payload<F>;
	readonly [EventTypeId]: { readonly tag: string; readonly fields: F };
	readonly tag: string;
	/**
	 * Tells the Event's listeners, from the App's `listen`: plain ones run now,
	 * in order; Jobs are queued. Fails with the listeners' failures after all
	 * have run. A payload that doesn't fit the Event's fields is a defect, and
	 * no listener runs.
	 */
	dispatch(payload: Payload<F>): Effect.Effect<void, ListenerError>;
	readonly "~spacefn/self"?: Self;
}

export type AnyEvent = EventClass<any, any>;

type EventPayload<E> = E extends EventClass<any, infer F> ? Payload<F> : never;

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
 */
export const Class =
	<Self = never>(tag: string) =>
	<const F extends PayloadFields>(fields: F): EventClass<Self, F> => {
		const { encode } = payloadCodec(fields);
		class Event {
			static readonly [EventTypeId] = { tag, fields };
			static readonly tag = tag;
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
					if (Option.isSome(bus))
						yield* bus.value
							.publish(eventTopic(tag), "")
							.pipe(
								Effect.catchCause((cause) =>
									Effect.logWarning(`${tag}: live Queries not told`, cause),
								),
							);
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

/**
 * Wires an Event to its listeners, for the `listen` of an App's `entry.ts`.
 * A Job listener is queued with the Event's payload; any other runs inline.
 *
 * ```ts
 * listen: [Listen.to(ShopCreated, [SendWelcome, (event) => Effect.log(event.shop.name)])],
 * ```
 */
export const to = <
	E extends AnyEvent,
	const L extends readonly (
		| JobListener<EventPayload<E>, any>
		| InlineListener<EventPayload<E>, any, any>
	)[],
>(
	event: E,
	listeners: L,
): Listening<ListenerRequirements<L[number]>> => ({
	[ListeningTypeId]: { event: event.tag, listeners },
});
