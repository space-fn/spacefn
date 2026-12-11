import {
	Clock,
	Duration,
	Effect,
	Exit,
	Layer,
	PubSub,
	Schedule,
	Scope,
	Semaphore,
	Stream,
} from "effect";
import * as Redis from "effect/persistence/Redis";
import { BusError } from "spacefn";
import {
	BusService as Bus,
	type BusShape,
	joinOver,
	presenceTopic,
} from "spacefn/internal/runtime";

import { RedisPrefix } from "./redis-prefix.ts";

/**
 * How many messages of a topic wait for a subscriber that reads slower than they
 * arrive (a page on a stalled connection). Past it the oldest are dropped, so
 * one such subscriber can't fill the memory.
 */
export const BUFFER = 1024;
/** How often a joined connection marks its Presence entry as still there. */
export const PRESENCE_REFRESH = Duration.seconds(15);
/** A Presence entry not marked for this long is gone: its process stopped without leaving. */
export const PRESENCE_GONE_MILLIS = 30_000;
/** A topic's Presence hash outlives its last refresh by this long, then Redis drops it. */
const PRESENCE_KEEP_MILLIS = 2 * PRESENCE_GONE_MILLIS;

interface Topic {
	readonly pubsub: PubSub.PubSub<string>;
	readonly scope: Scope.Closeable;
	subscribers: number;
}

interface Stored {
	readonly conn: string;
	readonly member: string;
	readonly seen: number;
}

const parse = (text: string): Stored | undefined => {
	try {
		return JSON.parse(text) as Stored;
	} catch {
		return undefined;
	}
};

/**
 * Bus on Redis publish and subscribe, so a Worker or another replica can
 * publish to the web process's live pages. A process holds one Redis
 * subscription per topic it has subscribers for, and resubscribes when the
 * connection drops. Presence is a Redis hash per topic.
 */
export const busLayer: Layer.Layer<Bus, never, Redis.Redis> = Layer.effect(
	Bus,
	Effect.gen(function* () {
		const redis = yield* Redis.Redis;
		const prefix = yield* RedisPrefix;
		const channel = (topic: string) => `${prefix}bus:${topic}`;
		const presenceKey = (topic: string) => `${prefix}presence:${topic}`;
		const topics = new Map<string, Topic>();
		const lock = yield* Semaphore.make(1);

		/** Forwards the topic's Redis messages to its subscribers, resubscribing after a dropped connection. */
		const listen = (topic: string, pubsub: PubSub.PubSub<string>) =>
			Effect.gen(function* () {
				const messages = yield* redis.subscribe(channel(topic));
				return Stream.fromQueue(messages).pipe(
					Stream.runForEach(({ message }) => PubSub.publish(pubsub, message)),
				);
			});

		const open = (topic: string) =>
			Effect.gen(function* () {
				const scope = yield* Scope.make();
				const pubsub = yield* PubSub.sliding<string>(BUFFER);
				// Subscribed before `subscribe` returns, so nothing published after it is missed.
				const first = yield* listen(topic, pubsub).pipe(Scope.provide(scope));
				const again = Effect.scoped(Effect.flatten(listen(topic, pubsub)));
				yield* first.pipe(
					Effect.andThen(Effect.fail(new Redis.RedisError({ cause: "subscription ended" }))),
					Effect.catchCause((cause) =>
						Effect.logWarning("Bus: the Redis subscription dropped, subscribing again", cause).pipe(
							Effect.andThen(
								again.pipe(
									Effect.catchCause((cause) =>
										Effect.logWarning("Bus: the Redis subscription dropped", cause),
									),
									Effect.repeat(Schedule.spaced(Duration.seconds(1))),
								),
							),
						),
					),
					Effect.forkIn(scope),
				);
				return { pubsub, scope, subscribers: 0 } satisfies Topic;
			});

		const bus: Pick<BusShape, "publish" | "subscribe"> = {
			// Delivered here too through this process's own subscription, like everywhere else.
			publish: (topic, message) =>
				redis.send("PUBLISH", channel(topic), message).pipe(
					Effect.asVoid,
					Effect.mapError(
						(error) => new BusError({ operation: "publish", topic, cause: error.cause }),
					),
				),
			subscribe: (topic) =>
				Effect.gen(function* () {
					const entry = yield* lock.withPermit(
						Effect.gen(function* () {
							const entry = topics.get(topic) ?? (yield* open(topic));
							topics.set(topic, entry);
							entry.subscribers++;
							return entry;
						}),
					);
					yield* Effect.addFinalizer(() =>
						lock.withPermit(
							Effect.suspend(() => {
								if (--entry.subscribers > 0) return Effect.void;
								topics.delete(topic);
								return Scope.close(entry.scope, Exit.void);
							}),
						),
					);
					return Stream.fromSubscription(yield* PubSub.subscribe(entry.pubsub));
				}).pipe(Effect.mapError((cause) => new BusError({ operation: "subscribe", topic, cause }))),
		};

		const store = (topic: string, conn: string, member: string) =>
			Effect.flatMap(Clock.currentTimeMillis, (seen) =>
				redis
					.send("HSET", presenceKey(topic), conn, JSON.stringify({ conn, member, seen }))
					.pipe(
						Effect.andThen(redis.send("PEXPIRE", presenceKey(topic), String(PRESENCE_KEEP_MILLIS))),
					),
			);
		const entries = (topic: string) =>
			redis
				.send<string[]>("HVALS", presenceKey(topic))
				.pipe(Effect.map((values) => values.flatMap((value) => parse(value) ?? [])));
		const remove = (topic: string, conn: string) =>
			redis.send<number>("HDEL", presenceKey(topic), conn).pipe(Effect.map((n) => Number(n) > 0));

		/**
		 * Marks the entry as still there, and removes the entries of connections whose
		 * process stopped, announcing each as gone.
		 */
		const refresh = (topic: string, conn: string, member: string) =>
			Effect.gen(function* () {
				yield* store(topic, conn, member);
				const now = yield* Clock.currentTimeMillis;
				for (const entry of yield* entries(topic)) {
					if (entry.seen >= now - PRESENCE_GONE_MILLIS || !(yield* remove(topic, entry.conn)))
						continue;
					yield* bus.publish(
						presenceTopic(topic),
						JSON.stringify({ _tag: "Leave", conn: entry.conn, member: entry.member }),
					);
				}
			}).pipe(
				Effect.catchCause((cause) => Effect.logWarning("Presence: refreshing failed", cause)),
			);

		const join = joinOver(bus, {
			join: (topic, { conn, member }) => store(topic, conn, member),
			leave: (topic, { conn }) => remove(topic, conn),
			list: (topic) =>
				Effect.flatMap(Clock.currentTimeMillis, (now) =>
					Effect.map(entries(topic), (all) =>
						all
							.filter((entry) => entry.seen >= now - PRESENCE_GONE_MILLIS)
							.map(({ conn, member }) => ({ conn, member })),
					),
				),
			keep: (topic, { conn, member }) =>
				Effect.asVoid(
					Effect.forkScoped(
						Effect.repeat(
							Effect.delay(refresh(topic, conn, member), PRESENCE_REFRESH),
							Schedule.forever,
						),
					),
				),
		});

		return { ...bus, join };
	}),
);
