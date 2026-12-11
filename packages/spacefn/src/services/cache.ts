import { Effect, Exit, Option, Schema } from "effect";

import type { DurationInput } from "../duration.ts";
import { Kv, kvPersistence, type KvError } from "./kv.ts";

export interface CacheOptions<V extends Schema.Top, K extends Schema.Top | undefined = undefined> {
	/** The Schema of the key, for one entry per value: a user's id, say. Without it, one entry for the name. */
	readonly key?: K;
	/** The Schema of the cached value. It is stored as JSON through it. */
	readonly value: V;
	/** How long an entry is kept. Without it, until `delete`. */
	readonly ttl?: DurationInput;
}

/** The arguments that name one entry of a declaration: its key, or none. */
type KeyArgs<K> = K extends Schema.Top ? [key: K["Type"]] : [];

/** A typed cache declared with `Cache.make`, on Kv. */
export interface CacheDeclaration<Name extends string, A, K extends Schema.Top | undefined> {
	readonly name: Name;
	/**
	 * The cached value, else `effect`'s, which is then cached. A Kv failure, or
	 * an entry that no longer decodes (its schema changed), counts as a miss,
	 * and a failed write is logged: the cache never fails the read. Callers that
	 * miss together, in one isolate or process, share one run of `effect`.
	 */
	readonly remember: <E, R>(
		...args: [...KeyArgs<K>, effect: Effect.Effect<A, E, R>]
	) => Effect.Effect<A, E, R | Kv>;
	/** The cached value, if there is one and it decodes. */
	readonly get: (...key: KeyArgs<K>) => Effect.Effect<Option.Option<A>, never, Kv>;
	readonly put: (...args: [...KeyArgs<K>, value: A]) => Effect.Effect<void, KvError, Kv>;
	/** Drops the entry, so the next `remember` runs its effect: after a write that changes it. */
	readonly delete: (...key: KeyArgs<K>) => Effect.Effect<void, KvError, Kv>;
}

/** A run of `remember`'s effect that other callers of the same entry wait for. */
interface Flight<A> {
	done: boolean;
	value: Option.Option<A>;
}

const POLL_MILLIS = 20;
/** A caller stops waiting for another's run after this long and runs its own. */
const MAX_WAIT_MILLIS = 10_000;

const make = <
	const Name extends string,
	V extends Schema.Top,
	K extends Schema.Top | undefined = undefined,
>(
	name: Name,
	options: CacheOptions<V, K>,
): CacheDeclaration<Name, V["Type"], K> => {
	type A = V["Type"];
	// Stored as JSON text, through the schema's JSON form: dates, Options and the like survive.
	const codec = Schema.toCodecJson(options.value) as unknown as Schema.Codec<A, unknown>;
	const decode = Schema.decodeUnknownEffect(codec);
	const encode = Schema.encodeEffect(codec);
	const encodeKey = options.key
		? Schema.encodeSync(
				Schema.toCodecJson(options.key) as unknown as Schema.Codec<unknown, unknown>,
			)
		: undefined;
	const arity = encodeKey ? 1 : 0;
	const at = (args: readonly unknown[]) => {
		if (!encodeKey) return `cache:${name}`;
		const encoded = encodeKey(args[0]);
		return `cache:${name}:${typeof encoded === "string" ? encoded : JSON.stringify(encoded)}`;
	};
	const kvOptions = options.ttl === undefined ? undefined : { ttl: options.ttl };

	const get = (key: string) =>
		Effect.gen(function* () {
			const text = yield* Kv.get(key);
			if (Option.isNone(text)) return Option.none<A>();
			return Option.some(yield* decode(JSON.parse(text.value)));
		}).pipe(
			Effect.catchCause((cause) =>
				Effect.as(Effect.logDebug(`cache ${key}: read as a miss`, cause), Option.none<A>()),
			),
		);
	const put = (key: string, value: A) =>
		encode(value).pipe(
			Effect.orDie,
			Effect.flatMap((json) => Kv.set(key, JSON.stringify(json), kvOptions)),
		);
	// The run in flight per entry in this isolate or process, so a miss many requests share runs once.
	const flights = new Map<string, Flight<A>>();
	const remember = <E, R>(key: string, effect: Effect.Effect<A, E, R>) =>
		Effect.gen(function* () {
			const cached = yield* get(key);
			if (Option.isSome(cached)) return cached.value;
			const running = flights.get(key);
			if (running) {
				// Polled, not awaited: on a Worker, a request woken by another request's
				// fiber runs in that request's context and is canceled with it.
				for (let waited = 0; !running.done && waited < MAX_WAIT_MILLIS; waited += POLL_MILLIS)
					yield* Effect.sleep(POLL_MILLIS);
				if (Option.isSome(running.value)) return running.value.value;
				// It failed, or its request was dropped: this caller runs its own.
			}
			const mine: Flight<A> = { done: false, value: Option.none() };
			flights.set(key, mine);
			return yield* effect.pipe(
				Effect.tap((value) =>
					put(key, value).pipe(
						Effect.catchCause((cause) => Effect.logWarning(`cache ${key}: not stored`, cause)),
					),
				),
				Effect.onExit((exit) =>
					Effect.sync(() => {
						if (Exit.isSuccess(exit)) mine.value = Option.some(exit.value);
						mine.done = true;
						if (flights.get(key) === mine) flights.delete(key);
					}),
				),
			);
		});
	return {
		name,
		get: (...key) => get(at(key)),
		put: (...args) => put(at(args), args[arity] as A),
		delete: (...key) => Kv.delete(at(key)),
		remember: (...args) =>
			remember(at(args), args[arity] as Effect.Effect<A, unknown, unknown>) as never,
	};
};

/**
 * Typed caches on the Kv Capability, declared once by name (ADR 0029): the
 * Schema of the value, a TTL, and a `key` Schema for one entry per value.
 *
 * ```ts
 * const ShopList = Cache.make("shops", { value: Schema.Array(Shop), ttl: "10 minutes" });
 * const shops = yield* ShopList.remember(Shops.list);
 * yield* ShopList.delete(); // after creating a shop
 *
 * const OpenCount = Cache.make("open-todos", { key: Schema.Number, value: Schema.Number });
 * yield* OpenCount.remember(userId, countOpen(userId));
 * ```
 *
 * Kv keeps each entry across restarts, on every Platform, under
 * `cache:<name>` or `cache:<name>:<key>`.
 *
 * `Cache.persistence` backs effect/persistence with the same Kv, for a
 * `PersistedCache`: an in-memory cache in front, and concurrent lookups of a
 * key run once.
 */
export const Cache = { make, persistence: kvPersistence } as const;
