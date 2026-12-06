import { type Duration, Effect, Exit, Option, Schema } from "effect";

import { Kv, kvPersistence, type KvError } from "./kv.ts";

export interface CacheOptions {
	/** How long an entry is kept. Without it, until `forget`. */
	readonly ttl?: Duration.Input;
}

/** One typed cache entry on Kv, from `Cache.key`. */
export interface CacheKey<A> {
	/** Its Kv key: `cache:<name>`. */
	readonly key: string;
	/**
	 * The cached value, else `effect`'s, which is then cached. A Kv failure, or
	 * an entry that no longer decodes (its schema changed), counts as a miss,
	 * and a failed write is logged: the cache never fails the read. Callers that
	 * miss together, in one isolate or process, share one run of `effect`.
	 */
	readonly remember: <E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R | Kv>;
	/** The cached value, if there is one and it decodes. */
	readonly get: Effect.Effect<Option.Option<A>, never, Kv>;
	readonly put: (value: A) => Effect.Effect<void, KvError, Kv>;
	/** Drops the entry, so the next `remember` runs its effect: after a write that changes it. */
	readonly forget: Effect.Effect<void, KvError, Kv>;
}

/** A run of `remember`'s effect that other callers of the same entry wait for. */
interface Flight<A> {
	done: boolean;
	value: Option.Option<A>;
}

const POLL_MILLIS = 20;
/** A caller stops waiting for another's run after this long and runs its own. */
const MAX_WAIT_MILLIS = 10_000;

const key = <S extends Schema.Top>(
	name: string,
	schema: S,
	options: CacheOptions = {},
): CacheKey<S["Type"]> => {
	const at = `cache:${name}`;
	// Stored as JSON text, through the schema's JSON form: dates, Options and the like survive.
	const codec = Schema.toCodecJson(schema) as unknown as Schema.Codec<S["Type"], unknown>;
	const decode = Schema.decodeUnknownEffect(codec);
	const encode = Schema.encodeEffect(codec);
	const kvOptions = options.ttl === undefined ? undefined : { ttl: options.ttl };

	const get = Effect.gen(function* () {
		const text = yield* Kv.get(at);
		if (Option.isNone(text)) return Option.none();
		return Option.some(yield* decode(JSON.parse(text.value)));
	}).pipe(
		Effect.catchCause((cause) =>
			Effect.as(Effect.logDebug(`cache ${name}: read as a miss`, cause), Option.none()),
		),
	);
	const put = (value: S["Type"]) =>
		encode(value).pipe(
			Effect.orDie,
			Effect.flatMap((json) => Kv.set(at, JSON.stringify(json), kvOptions)),
		);
	// The run in flight in this isolate or process, so a miss many requests share runs once.
	let flight: Flight<S["Type"]> | undefined;
	return {
		key: at,
		get,
		put,
		forget: Kv.delete(at),
		remember: (effect) =>
			Effect.gen(function* () {
				const cached = yield* get;
				if (Option.isSome(cached)) return cached.value;
				const running = flight;
				if (running) {
					// Polled, not awaited: on a Worker, a request woken by another request's
					// fiber runs in that request's context and is canceled with it.
					for (let waited = 0; !running.done && waited < MAX_WAIT_MILLIS; waited += POLL_MILLIS)
						yield* Effect.sleep(POLL_MILLIS);
					if (Option.isSome(running.value)) return running.value.value;
					// It failed, or its request was dropped: this caller runs its own.
				}
				const mine: Flight<S["Type"]> = { done: false, value: Option.none() };
				flight = mine;
				return yield* effect.pipe(
					Effect.tap((value) =>
						put(value).pipe(
							Effect.catchCause((cause) => Effect.logWarning(`cache ${name}: not stored`, cause)),
						),
					),
					Effect.onExit((exit) =>
						Effect.sync(() => {
							if (Exit.isSuccess(exit)) mine.value = Option.some(exit.value);
							mine.done = true;
							if (flight === mine) flight = undefined;
						}),
					),
				);
			}),
	};
};

/**
 * Typed cache entries on the Kv Capability. An entry has a name, the Schema
 * of its value and a TTL:
 *
 * ```ts
 * const ShopList = Cache.key("shops", Schema.Array(Shop), { ttl: "10 minutes" });
 * const shops = yield* ShopList.remember(Shops.list);
 * yield* ShopList.forget; // after creating a shop
 * ```
 *
 * A name per argument is a template string: `Cache.key(\`shop:${slug}\`, Shop)`.
 * Kv keeps each entry across restarts, on every Platform.
 *
 * `Cache.persistence` backs effect/persistence with the same Kv, for a
 * `PersistedCache`: an in-memory cache in front, and concurrent lookups of a
 * key run once.
 */
export const Cache = { key, persistence: kvPersistence } as const;
