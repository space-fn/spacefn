import { Clock, Context, Duration, Effect, Layer, Option, Schema } from "effect";
import { Persistence } from "effect/persistence";

export class KvError extends Schema.TaggedError<KvError>()("KvError", {
	operation: Schema.Literals(["get", "set", "delete"]),
	key: Schema.String,
	cause: Schema.optional(Schema.Defect()),
}) {}

export interface KvSetOptions {
	/** Drop the value after this long. */
	readonly ttl?: Duration.Input;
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
				Effect.map(Clock.currentTimeMillis, (now) => {
					const expiresAt =
						options?.ttl === undefined
							? undefined
							: now + Duration.toMillis(Duration.fromInputUnsafe(options.ttl));
					entries.set(key, { value, expiresAt });
				}),
			delete: (key) => Effect.sync(() => void entries.delete(key)),
		};
	});
}

const persistenceError = (message: string) => (cause: unknown) =>
	new Persistence.PersistenceError({ message, cause });

/** effect/persistence's backing store on Kv, each store's keys under `persist:<storeId>:`. */
const backing = Layer.effect(
	Persistence.BackingPersistence,
	Effect.gen(function* () {
		const kv = yield* Kv;
		return Persistence.BackingPersistence.of({
			make: (storeId) =>
				Effect.sync(() => {
					const at = (key: string) => `persist:${storeId}:${key}`;
					const get = (key: string) =>
						kv.get(at(key)).pipe(
							Effect.map((text) =>
								Option.isSome(text) ? (JSON.parse(text.value) as object) : undefined,
							),
							Effect.mapError(persistenceError(`Kv get ${key}`)),
						);
					const set = (key: string, value: object, ttl: Duration.Duration | undefined) =>
						kv
							.set(at(key), JSON.stringify(value), ttl === undefined ? undefined : { ttl })
							.pipe(Effect.mapError(persistenceError(`Kv set ${key}`)));
					return {
						get,
						// Each key is a round trip on a remote Kv, so a batch runs them at once.
						getMany: (keys) => Effect.forEach(keys, get, { concurrency: "unbounded" }) as never,
						set,
						setMany: (entries) =>
							Effect.forEach(entries, ([key, value, ttl]) => set(key, value, ttl), {
								concurrency: "unbounded",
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
	Persistence.layer.pipe(Layer.provide(backing));
