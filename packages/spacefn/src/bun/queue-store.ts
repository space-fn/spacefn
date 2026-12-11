import { Context, Effect, Layer } from "effect";
import * as Redis from "effect/persistence/Redis";

import { RedisPrefix } from "./redis-prefix.ts";

/** A message as a consumer claims it. */
export interface Claimed {
	readonly id: string;
	/** JSON text, or undefined when it was lost. */
	readonly body: string | undefined;
	readonly attempts: number;
	readonly sentAt: number;
}

/** A message as it waits, for reading a failed queue. */
export interface Stored {
	readonly id: string;
	readonly body: string | undefined;
	readonly sentAt: number;
}

/**
 * Where the Bun Platform's queues keep their messages: each message is due at a
 * time, and a consumer claims it by pushing that time out by its lease.
 */
export interface QueueStoreShape {
	/** Stores `body` on `queue`, due at `visibleAt`, with no attempts yet. Keeps `id` when given. */
	readonly send: (
		queue: string,
		body: string,
		visibleAt: number,
		sentAt: number,
		id?: string,
	) => Effect.Effect<string, Redis.RedisError>;
	/** Up to `limit` messages due by `now`, each leased until `until` with one more attempt, oldest sent first. */
	readonly claim: (
		queue: string,
		now: number,
		until: number,
		limit: number,
	) => Effect.Effect<readonly Claimed[], Redis.RedisError>;
	/** Deletes the message. True when it was there. */
	readonly remove: (queue: string, id: string) => Effect.Effect<boolean, Redis.RedisError>;
	/** Makes the message due at `at`. */
	readonly retry: (queue: string, id: string, at: number) => Effect.Effect<void, Redis.RedisError>;
	/** Leases the messages until `until`, those still leased at `now` only: one retried meanwhile keeps its time. */
	readonly renew: (
		queue: string,
		ids: readonly string[],
		now: number,
		until: number,
	) => Effect.Effect<void, Redis.RedisError>;
	/** Hands claimed messages back: due at once, without the attempt their claim counted. */
	readonly release: (
		queue: string,
		ids: readonly string[],
	) => Effect.Effect<void, Redis.RedisError>;
	/** The queues that hold messages. */
	readonly queues: Effect.Effect<readonly string[], Redis.RedisError>;
	/** Every message of `queue`, oldest sent first. */
	readonly messages: (queue: string) => Effect.Effect<readonly Stored[], Redis.RedisError>;
}

export class QueueStore extends Context.Service<QueueStore, QueueStoreShape>()(
	"spacefn/bun/QueueStore",
) {
	/** In this process's memory: for `space dev` and tests. */
	static readonly memory: Layer.Layer<QueueStore> = Layer.sync(QueueStore, () => memoryStore());
	/** On Redis, shared by every process and replica. */
	static readonly redis: Layer.Layer<QueueStore, never, Redis.Redis> = Layer.effect(
		QueueStore,
		Effect.gen(function* () {
			return redisStore(yield* Redis.Redis, yield* RedisPrefix);
		}),
	);
}

interface Message {
	readonly body: string;
	readonly sentAt: number;
	attempts: number;
	visibleAt: number;
}

const memoryStore = (): QueueStoreShape => {
	const queues = new Map<string, Map<string, Message>>();
	const of = (queue: string) => {
		let messages = queues.get(queue);
		if (!messages) queues.set(queue, (messages = new Map()));
		return messages;
	};
	const bySent = <A extends { readonly sentAt: number }>(a: A, b: A) => a.sentAt - b.sentAt;
	return {
		send: (queue, body, visibleAt, sentAt, id = crypto.randomUUID()) =>
			Effect.sync(() => {
				of(queue).set(id, { body, sentAt, attempts: 0, visibleAt });
				return id;
			}),
		claim: (queue, now, until, limit) =>
			Effect.sync(() =>
				[...of(queue)]
					.filter(([, message]) => message.visibleAt <= now)
					.sort(([, a], [, b]) => a.visibleAt - b.visibleAt)
					.slice(0, limit)
					.map(([id, message]) => {
						message.visibleAt = until;
						message.attempts++;
						return { id, body: message.body, attempts: message.attempts, sentAt: message.sentAt };
					})
					.sort(bySent),
			),
		remove: (queue, id) => Effect.sync(() => of(queue).delete(id)),
		retry: (queue, id, at) =>
			Effect.sync(() => {
				const message = of(queue).get(id);
				if (message) message.visibleAt = at;
			}),
		renew: (queue, ids, now, until) =>
			Effect.sync(() => {
				for (const id of ids) {
					const message = of(queue).get(id);
					if (message && message.visibleAt > now) message.visibleAt = until;
				}
			}),
		release: (queue, ids) =>
			Effect.sync(() => {
				for (const id of ids) {
					const message = of(queue).get(id);
					if (!message) continue;
					message.visibleAt = 0;
					message.attempts--;
				}
			}),
		queues: Effect.sync(() =>
			[...queues].filter(([, messages]) => messages.size > 0).map(([queue]) => queue),
		),
		messages: (queue) =>
			Effect.sync(() =>
				[...of(queue)].map(([id, { body, sentAt }]) => ({ id, body, sentAt })).sort(bySent),
			),
	};
};

/*
 * On Redis, queue `q` is a sorted set of message ids scored by when each is due
 * (`<prefix>queue:q`, the prefix `REDIS_PREFIX`), and three hashes from id to
 * its body, attempts and send time. `<prefix>queues` names the queues that were sent to.
 */
const queuesKey = (prefix: string) => `${prefix}queues`;
const keys = (prefix: string, queue: string) => {
	const due = `${prefix}queue:${queue}`;
	return [due, `${due}:body`, `${due}:attempts`, `${due}:sent`] as const;
};

const sendScript = Redis.script(
	(prefix: string, queue: string, id: string, body: string, visibleAt: number, sentAt: number) => [
		...keys(prefix, queue),
		queuesKey(prefix),
		id,
		body,
		String(visibleAt),
		String(sentAt),
		queue,
	],
	{
		lua: `redis.call("ZADD", KEYS[1], ARGV[3], ARGV[1])
redis.call("HSET", KEYS[2], ARGV[1], ARGV[2])
redis.call("HSET", KEYS[3], ARGV[1], 0)
redis.call("HSET", KEYS[4], ARGV[1], ARGV[4])
redis.call("SADD", KEYS[5], ARGV[5])
return 1`,
		numberOfKeys: 5,
	},
);

/** Flat: id, body, attempts, sent time, for each message claimed. */
const claimScript = Redis.script(
	(prefix: string, queue: string, now: number, until: number, limit: number) => [
		...keys(prefix, queue),
		String(now),
		String(until),
		String(limit),
	],
	{
		lua: `local ids = redis.call("ZRANGEBYSCORE", KEYS[1], "-inf", ARGV[1], "LIMIT", 0, tonumber(ARGV[3]))
local out = {}
for _, id in ipairs(ids) do
  redis.call("ZADD", KEYS[1], ARGV[2], id)
  local attempts = redis.call("HINCRBY", KEYS[3], id, 1)
  table.insert(out, id)
  table.insert(out, redis.call("HGET", KEYS[2], id) or "")
  table.insert(out, tostring(attempts))
  table.insert(out, redis.call("HGET", KEYS[4], id) or "0")
end
return out`,
		numberOfKeys: 4,
	},
).withReturnType<readonly unknown[]>();

const removeScript = Redis.script(
	(prefix: string, queue: string, id: string) => [...keys(prefix, queue), id],
	{
		lua: `local gone = redis.call("ZREM", KEYS[1], ARGV[1])
redis.call("HDEL", KEYS[2], ARGV[1])
redis.call("HDEL", KEYS[3], ARGV[1])
redis.call("HDEL", KEYS[4], ARGV[1])
return gone`,
		numberOfKeys: 4,
	},
).withReturnType<number>();

const renewScript = Redis.script(
	(prefix: string, queue: string, now: number, until: number, ids: readonly string[]) => [
		keys(prefix, queue)[0],
		String(now),
		String(until),
		...ids,
	],
	{
		lua: `for i = 3, #ARGV do
  local at = redis.call("ZSCORE", KEYS[1], ARGV[i])
  if at and tonumber(at) > tonumber(ARGV[1]) then redis.call("ZADD", KEYS[1], ARGV[2], ARGV[i]) end
end
return 1`,
		numberOfKeys: 1,
	},
);

const releaseScript = Redis.script(
	(prefix: string, queue: string, ids: readonly string[]) => [...keys(prefix, queue), ...ids],
	{
		lua: `for i = 1, #ARGV do
  if redis.call("ZSCORE", KEYS[1], ARGV[i]) then
    redis.call("ZADD", KEYS[1], 0, ARGV[i])
    redis.call("HINCRBY", KEYS[3], ARGV[i], -1)
  end
end
return 1`,
		numberOfKeys: 4,
	},
);

const redisStore = (redis: Redis.Redis["Service"], prefix: string): QueueStoreShape => {
	const send = redis.eval(sendScript);
	const claim = redis.eval(claimScript);
	const remove = redis.eval(removeScript);
	const renew = redis.eval(renewScript);
	const release = redis.eval(releaseScript);
	return {
		send: (queue, body, visibleAt, sentAt, id = crypto.randomUUID()) =>
			Effect.as(send(prefix, queue, id, body, visibleAt, sentAt), id),
		claim: (queue, now, until, limit) =>
			Effect.map(claim(prefix, queue, now, until, limit), (reply) => {
				const flat = reply;
				const claimed: Claimed[] = [];
				for (let i = 0; i < flat.length; i += 4)
					claimed.push({
						id: String(flat[i]),
						body: flat[i + 1] === "" ? undefined : String(flat[i + 1]),
						attempts: Number(flat[i + 2]),
						sentAt: Number(flat[i + 3]),
					});
				return claimed.sort((a, b) => a.sentAt - b.sentAt);
			}),
		remove: (queue, id) => Effect.map(remove(prefix, queue, id), (gone) => Number(gone) > 0),
		retry: (queue, id, at) =>
			Effect.asVoid(redis.send("ZADD", keys(prefix, queue)[0], "XX", String(at), id)),
		renew: (queue, ids, now, until) =>
			ids.length === 0 ? Effect.void : Effect.asVoid(renew(prefix, queue, now, until, ids)),
		release: (queue, ids) =>
			ids.length === 0 ? Effect.void : Effect.asVoid(release(prefix, queue, ids)),
		queues: Effect.gen(function* () {
			const named = yield* redis.send<readonly string[]>("SMEMBERS", queuesKey(prefix));
			const held: string[] = [];
			for (const queue of named)
				if (Number(yield* redis.send("ZCARD", keys(prefix, queue)[0])) > 0) held.push(queue);
			return held.sort();
		}),
		messages: (queue) =>
			Effect.gen(function* () {
				const [due, bodies, , sent] = keys(prefix, queue);
				const ids = yield* redis.send<readonly string[]>("ZRANGE", due, "0", "-1");
				if (ids.length === 0) return [];
				const body = yield* redis.send<readonly (string | null)[]>("HMGET", bodies, ...ids);
				const at = yield* redis.send<readonly (string | null)[]>("HMGET", sent, ...ids);
				return ids
					.map((id, i) => ({ id, body: body[i] ?? undefined, sentAt: Number(at[i] ?? 0) }))
					.sort((a, b) => a.sentAt - b.sentAt);
			}),
	};
};
