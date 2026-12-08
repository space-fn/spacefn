import { Context, Effect, Layer, PubSub, Schema, type Scope, Stream } from "effect";

export class BusError extends Schema.TaggedError<BusError>()("BusError", {
	operation: Schema.Literals(["publish", "subscribe", "join"]),
	topic: Schema.String,
	cause: Schema.optional(Schema.Defect()),
}) {}

/** The Bus topic an Event's dispatch publishes to, which a live Query's `refreshOn` watches. */
export const eventTopic = (tag: string) => `event:${tag}`;

/**
 * A Bus topic made for a live Query's `refreshOn`, such as
 * `Notifications.topic(user)`. Only spacefn makes them, so an App can't
 * spell one by hand.
 */
export interface LiveTopic {
	readonly "~spacefn/LiveTopic": string;
}

/** @internal Makes a Bus topic one a live Query may watch. */
export const liveTopic = (topic: string): LiveTopic => ({ "~spacefn/LiveTopic": topic });

export const isLiveTopic = (value: unknown): value is LiveTopic =>
	typeof value === "object" && value !== null && "~spacefn/LiveTopic" in value;

/** The Bus topic of a {@link LiveTopic}. */
export const topicOf = (topic: LiveTopic): string => topic["~spacefn/LiveTopic"];

/** One connection joined to a topic's Presence: `member` is its JSON, the same for one user's tabs. */
export interface PresenceEntry {
	readonly conn: string;
	readonly member: string;
}

/**
 * What a connection joined to a topic hears, per connection: who is there
 * when it joins, then each connection that joins or leaves after.
 */
export type PresenceSignal =
	| { readonly _tag: "Sync"; readonly entries: readonly PresenceEntry[] }
	| ({ readonly _tag: "Join" } & PresenceEntry)
	| ({ readonly _tag: "Leave" } & PresenceEntry);

/** @internal Where the connections of a topic's Presence are kept, for {@link joinOver}. */
export interface PresenceStore {
	readonly add: (topic: string, entry: PresenceEntry) => Effect.Effect<void, unknown>;
	/** Whether it was there. */
	readonly remove: (topic: string, entry: PresenceEntry) => Effect.Effect<boolean, unknown>;
	readonly list: (topic: string) => Effect.Effect<readonly PresenceEntry[], unknown>;
	/** Runs while the entry is joined, such as marking it as still there. */
	readonly keep?: (topic: string, entry: PresenceEntry) => Effect.Effect<void, never, Scope.Scope>;
}

/** @internal The Bus topic a Presence's joins and leaves go out on. */
export const presenceTopic = (topic: string) => `presence:${topic}`;

/**
 * @internal `join` over a Bus's `publish` and `subscribe` and a store: the
 * entry is added and announced, then removed and announced when the scope
 * closes. It listens before it reads the store, so no join or leave is missed.
 */
export const joinOver =
	(bus: Pick<BusShape, "publish" | "subscribe">, store: PresenceStore): BusShape["join"] =>
	(topic, member) =>
		Effect.gen(function* () {
			const entry: PresenceEntry = { conn: crypto.randomUUID(), member };
			const signals = yield* bus.subscribe(presenceTopic(topic));
			const announce = (tag: "Join" | "Leave") =>
				bus.publish(presenceTopic(topic), JSON.stringify({ _tag: tag, ...entry }));
			yield* Effect.acquireRelease(Effect.andThen(store.add(topic, entry), announce("Join")), () =>
				store.remove(topic, entry).pipe(
					Effect.flatMap((was) => (was ? announce("Leave") : Effect.void)),
					Effect.ignore,
				),
			);
			if (store.keep) yield* store.keep(topic, entry);
			const entries = yield* store.list(topic);
			return Stream.concat(
				Stream.make({ _tag: "Sync", entries } as PresenceSignal),
				Stream.map(signals, (json) => JSON.parse(json) as PresenceSignal),
			);
		}).pipe(
			Effect.mapError((cause) =>
				cause instanceof BusError ? cause : new BusError({ operation: "join", topic, cause }),
			),
		);

export interface BusShape {
	/** Sends `message` to everyone subscribed to `topic` right now. Nothing is stored. */
	readonly publish: (topic: string, message: string) => Effect.Effect<void, BusError>;
	/**
	 * Subscribes to `topic` for as long as the scope lives. The subscription is
	 * open once this Effect returns, so a page can subscribe, render the current
	 * state, and still see every update published after that.
	 */
	readonly subscribe: (
		topic: string,
	) => Effect.Effect<Stream.Stream<string, BusError>, BusError, Scope.Scope>;
	/**
	 * Joins `topic`'s Presence as `member` (its JSON) for as long as the scope
	 * lives, and hears who is there and who joins and leaves after.
	 */
	readonly join: (
		topic: string,
		member: string,
	) => Effect.Effect<Stream.Stream<PresenceSignal, BusError>, BusError, Scope.Scope>;
}

/**
 * Fan-out of change notices to live connections (SSE re-renders). A Durable
 * Object hub on Cloudflare, PubSub plus the state database on Bun (so other
 * processes reach it), an in-process PubSub in tests.
 */
export class Bus extends Context.Service<Bus, BusShape>()("spacefn/Bus") {
	static readonly publish = (topic: string, message: string): Effect.Effect<void, BusError, Bus> =>
		Bus.use((bus) => bus.publish(topic, message));
	static readonly subscribe = (
		topic: string,
	): Effect.Effect<Stream.Stream<string, BusError>, BusError, Bus | Scope.Scope> =>
		Bus.use((bus) => bus.subscribe(topic));

	/**
	 * `effect`'s result, then again after each message on `topics`, for as long
	 * as the stream is read. It subscribes before the first run, so no update in
	 * between is missed, and a burst of messages causes one rerun. Backs a live
	 * `Query.StreamService` or a Datastar `watch`.
	 */
	static readonly watch = <A, E, R>(
		topics: readonly string[],
		effect: Effect.Effect<A, E, R>,
	): Stream.Stream<A, E | BusError, Bus | R> =>
		Stream.unwrap(
			Effect.gen(function* () {
				const changes = yield* Effect.forEach(topics, (topic) => Bus.subscribe(topic));
				const notices = Stream.mergeAll(changes, { concurrency: "unbounded" }).pipe(
					Stream.buffer({ capacity: 1, strategy: "sliding" }),
				);
				const once = Stream.fromEffect(effect);
				return Stream.concat(
					once,
					Stream.flatMap(notices, () => once),
				);
			}),
		);

	static readonly memory: Layer.Layer<Bus> = Layer.sync(Bus, () => {
		const topics = new Map<string, PubSub.PubSub<string>>();
		const topicOf = (topic: string) =>
			Effect.gen(function* () {
				const existing = topics.get(topic);
				if (existing) return existing;
				const created = yield* PubSub.unbounded<string>();
				topics.set(topic, created);
				return created;
			});
		const members = new Map<string, Map<string, string>>();
		const bus: Pick<BusShape, "publish" | "subscribe"> = {
			publish: (topic, message) =>
				Effect.suspend(() => {
					const pubsub = topics.get(topic);
					return pubsub ? Effect.asVoid(PubSub.publish(pubsub, message)) : Effect.void;
				}),
			subscribe: (topic) =>
				topicOf(topic).pipe(
					Effect.flatMap(PubSub.subscribe),
					Effect.map((subscription) => Stream.fromSubscription(subscription)),
				),
		};
		const join = joinOver(bus, {
			add: (topic, { conn, member }) =>
				Effect.sync(() => {
					const entries = members.get(topic) ?? new Map<string, string>();
					members.set(topic, entries.set(conn, member));
				}),
			remove: (topic, { conn }) => Effect.sync(() => members.get(topic)?.delete(conn) ?? false),
			list: (topic) =>
				Effect.sync(() =>
					[...(members.get(topic) ?? [])].map(([conn, member]) => ({ conn, member })),
				),
		});
		return { ...bus, join };
	});
}
