import { Clock, Context, Duration, Effect, Layer, Option, Schema } from "effect";
import { Persistence } from "effect/persistence";

import type { DurationInput } from "../duration.ts";

export class KvError extends Schema.TaggedError<KvError>()("KvError", {
	operation: Schema.Literals(["get", "set", "delete"]),
	key: Schema.String,
	cause: Schema.optional(Schema.Defect()),
}) {}

export interface KvSetOptions {
	/**
	 * Drop the value after this long. It has to be above zero and finite: for a
	 * value that never expires leave it out, and `delete` one that should go now.
	 */
	readonly ttl?: DurationInput;
}

export interface KvShape {
	readonly get: (key: string) => Effect.Effect<Option.Option<string>, KvError>;
	readonly set: (
		key: string,
		value: string,
		options?: KvSetOptions,
	) => Effect.Effect<void, KvError>;
	readonly delete: (key: string) => Effect.Effect<void, KvError>;
}

/**
 * String key-value storage with optional expiry. Workers KV on Cloudflare, a
 * table in the state libSQL database on Bun, a Map in tests.
 */
export class Kv extends Context.Service<Kv, KvShape>()("spacefn/Kv") {
	/** The value at `key`, if it's there and hasn't expired: `yield* Kv.get("theme")`. */
	static readonly get = (key: string): Effect.Effect<Option.Option<string>, KvError, Kv> =>
		Kv.use((kv) => kv.get(key));
	static readonly set = (
		key: string,
		value: string,
		options?: KvSetOptions,
	): Effect.Effect<void, KvError, Kv> => Kv.use((kv) => kv.set(key, value, options));
	static readonly delete = (key: string): Effect.Effect<void, KvError, Kv> =>
		Kv.use((kv) => kv.delete(key));

	/**
	 * A `set`'s TTL in milliseconds, for a Kv driver: `undefined` without one, and a
	 * `KvError` for one that isn't finite and above zero, which each store would
	 * otherwise read its own way.
	 */
	static readonly ttlMillis = (
		key: string,
		options: KvSetOptions | undefined,
	): Effect.Effect<number | undefined, KvError> => {
		if (options?.ttl === undefined) return Effect.succeed(undefined);
		const millis = Duration.toMillis(Duration.fromInputUnsafe(options.ttl));
		return Number.isFinite(millis) && millis > 0
			? Effect.succeed(millis)
			: Effect.fail(
					new KvError({
						operation: "set",
						key,
						cause: new Error(
							`A Kv TTL has to be above zero and finite, got ${millis} ms. Leave it out for a value that never expires`,
						),
					}),
				);
	};

	/** In-process store; TTLs follow the Effect Clock, so `TestClock` can move time. */
	static readonly memory: Layer.Layer<Kv> = Layer.sync(Kv, () => {
		const entries = new Map<string, { value: string; expiresAt: number | undefined }>();
		return {
			get: (key) =>
				Effect.map(Clock.currentTimeMillis, (now) => {
					const entry = entries.get(key);
					if (!entry) return Option.none();
					if (entry.expiresAt !== undefined && entry.expiresAt <= now) {
						entries.delete(key);
						return Option.none();
					}
					return Option.some(entry.value);
				}),
			set: (key, value, options) =>
				Effect.gen(function* () {
					const ttl = yield* Kv.ttlMillis(key, options);
					const now = yield* Clock.currentTimeMillis;
					entries.set(key, { value, expiresAt: ttl === undefined ? undefined : now + ttl });
				}),
			delete: (key) => Effect.sync(() => void entries.delete(key)),
		};
	});
}

const persistenceError = (message: string) => (cause: unknown) =>
	new Persistence.PersistenceError({ message, cause });

/** A batch of a persisted store reads or writes this many keys at a time. */
const BATCH_CONCURRENCY = 16;

/** A stored entry; one that is not JSON (damaged, or another writer's) is a miss. */
const parseEntry = (text: string): object | undefined => {
	try {
		const value: unknown = JSON.parse(text);
		return typeof value === "object" && value !== null ? value : undefined;
	} catch {
		return undefined;
	}
};

/** effect/persistence's backing store on Kv, each store's keys under `persist:<storeId>:`. */
export const kvBacking = Layer.effect(
	Persistence.BackingPersistence,
	Effect.gen(function* () {
		const kv = yield* Kv;
		return Persistence.BackingPersistence.of({
			make: (storeId) =>
				Effect.sync(() => {
					const at = (key: string) => `persist:${storeId}:${key}`;
					const get = (key: string) =>
						kv.get(at(key)).pipe(
							Effect.map((text) => (Option.isSome(text) ? parseEntry(text.value) : undefined)),
							Effect.mapError(persistenceError(`Kv get ${key}`)),
						);
					// A cache computes its TTLs: an infinite one is no expiry, and zero keeps nothing.
					const set = (key: string, value: object, ttl: Duration.Duration | undefined) =>
						(ttl !== undefined && Duration.toMillis(ttl) <= 0
							? kv.delete(at(key))
							: kv.set(
									at(key),
									JSON.stringify(value),
									ttl === undefined || !Duration.isFinite(ttl) ? undefined : { ttl },
								)
						).pipe(Effect.mapError(persistenceError(`Kv set ${key}`)));
					return {
						get,
						// Each key is a round trip on a remote Kv, so a batch runs some at once.
						getMany: (keys) =>
							Effect.forEach(keys, get, { concurrency: BATCH_CONCURRENCY }) as never,
						set,
						setMany: (entries) =>
							Effect.forEach(entries, ([key, value, ttl]) => set(key, value, ttl), {
								concurrency: BATCH_CONCURRENCY,
								discard: true,
							}),
						remove: (key) =>
							kv.delete(at(key)).pipe(Effect.mapError(persistenceError(`Kv delete ${key}`))),
						// Kv lists no keys, so a store can't be cleared; remove each entry instead.
						clear: Effect.fail(
							new Persistence.PersistenceError({
								message: `Kv can't clear the store ${storeId}: remove its entries one by one`,
							}),
						),
					};
				}),
		});
	}),
);

/**
 * effect/persistence on the Platform's Kv, for `PersistedCache` and the
 * like: what they store survives restarts and is shared by every instance.
 *
 * ```ts
 * services: [platform(manifest), resources(manifest), Cache.persistence],
 * // then, in a Layer of the App's:
 * const rates = yield* PersistedCache.make(fetchRate, { storeId: "rates", timeToLive: () => "1 hour" });
 * ```
 */
export const kvPersistence: Layer.Layer<Persistence.Persistence, never, Kv> =
	Persistence.layer.pipe(Layer.provide(kvBacking));
