// `Bus` from `spacefn`: topics declared once with `Bus.make`, over the Platform's Bus.
import { Effect, Schema, type Scope, Stream } from "effect";

import { Bus as BusService, type BusError, isLiveTopic, type LiveTopic, topicOf } from "./bus.ts";

export interface BusOptions<M extends Schema.Top> {
	/** The Schema of each message. It goes out as JSON through it. */
	readonly message: M;
}

/** A Bus topic and the Schema of its messages, declared with `Bus.make`. */
export interface BusDeclaration<Name extends string, A> {
	readonly name: Name;
	/** Sends `message` to everyone subscribed right now. Nothing is stored. */
	readonly publish: (message: A) => Effect.Effect<void, BusError, Bus>;
	/**
	 * The messages, for as long as the scope lives. The subscription is open once
	 * this Effect returns, so nothing published after it is missed. A message that
	 * doesn't decode is logged and skipped.
	 */
	readonly subscribe: Effect.Effect<Stream.Stream<A, BusError>, BusError, Bus | Scope.Scope>;
}

const TopicTypeId = "~spacefn/BusTopic";

/** @internal The Bus topic of a declaration. */
export const busTopic = (bus: BusDeclaration<string, unknown> | LiveTopic): string =>
	isLiveTopic(bus) ? topicOf(bus) : (bus as unknown as { [TopicTypeId]: string })[TopicTypeId];

/**
 * A Bus topic, declared once by name (ADR 0008), with the Schema of its
 * messages. Open pages watch it with `Datastar.watch([TodosChanged], render)`.
 *
 * ```ts
 * const TodosChanged = Bus.make("todos", { message: Schema.Literal("changed") });
 * yield* TodosChanged.publish("changed");
 * ```
 */
export const make = <const Name extends string, M extends Schema.Top>(
	name: Name,
	options: BusOptions<M>,
): BusDeclaration<Name, M["Type"]> => {
	type A = M["Type"];
	const topic = `bus:${name}`;
	const codec = Schema.fromJsonString(
		Schema.toCodecJson(options.message),
	) as unknown as Schema.Codec<A, string>;
	const decode = Schema.decodeEffect(codec);
	const encode = Schema.encodeEffect(codec);
	return {
		name,
		[TopicTypeId]: topic,
		publish: (message) =>
			encode(message).pipe(
				Effect.orDie,
				Effect.flatMap((json) => BusService.publish(topic, json)),
			),
		subscribe: Effect.map(BusService.subscribe(topic), (messages) =>
			Stream.mapEffect(messages, (json) =>
				decode(json).pipe(
					Effect.map((message) => [message]),
					Effect.catch((cause) =>
						Effect.as(
							Effect.logWarning(`A message on Bus "${name}" doesn't decode`, cause),
							[] as A[],
						),
					),
				),
			).pipe(Stream.flattenIterable),
		),
	} as BusDeclaration<Name, A>;
};

/** Topics on the Platform's Bus: `Bus.make(name, { message })`. */
export const Bus = { make } as const;
/** The Bus Capability, as Effects that need it name it. */
export type Bus = BusService;
