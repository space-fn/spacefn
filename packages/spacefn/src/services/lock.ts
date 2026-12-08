import { Clock, Context, Duration, Effect, Layer, Option, Schema } from "effect";

import type { DurationInput } from "../duration.ts";

export class LockError extends Schema.TaggedError<LockError>()("LockError", {
	key: Schema.String,
	cause: Schema.optional(Schema.Defect()),
}) {}

/** `with` found the Lock held, and it wasn't freed within `wait`. */
export class LockTaken extends Schema.TaggedError<LockTaken>()("LockTaken", {
	lock: Schema.String,
}) {
	override get message() {
		return `The lock ${this.lock} is taken`;
	}
}

/**
 * What a Platform stores Locks in. Both calls are atomic on the store, so of
 * two callers at once only one takes a free key.
 */
export interface LockShape {
	/**
	 * Takes `key` for `token` until `ttlMillis` from now, when it is free or its
	 * holder's time has passed. `false` when someone else holds it.
	 */
	readonly acquire: (
		key: string,
		token: string,
		ttlMillis: number,
	) => Effect.Effect<boolean, LockError>;
	/** Frees `key` when `token` holds it, and does nothing otherwise. */
	readonly release: (key: string, token: string) => Effect.Effect<void, LockError>;
}

export interface LockOptions<K extends Schema.Top | undefined> {
	/** The Schema of the key, for one Lock per value: a shop's id, say. Without it, one Lock. */
	readonly key?: K;
	/** How long a holder keeps it at most, so a crashed holder can't keep it. */
	readonly ttl: DurationInput;
}

export interface WithOptions {
	/** How long to keep trying while someone else holds it. Without it, `LockTaken` at once. */
	readonly wait?: DurationInput;
}

/** The arguments that name one Lock of a declaration: none, or its key. */
type KeyArgs<K> = K extends Schema.Top ? [key: K["Type"]] : [];

/** A Lock declared with `Lock.make`. */
export interface LockDeclaration<Name extends string, K extends Schema.Top | undefined> {
	readonly name: Name;
	readonly ttl: Duration.Duration;
	/** Takes the Lock, `Some({ token })` for its holder, or `None` when someone else holds it. */
	readonly acquire: (
		...key: KeyArgs<K>
	) => Effect.Effect<Option.Option<{ token: string }>, LockError, Lock>;
	/** Frees the Lock when `token` holds it. Another token does nothing, so only the holder frees it. */
	readonly release: (
		...args: [...KeyArgs<K>, token: string]
	) => Effect.Effect<void, LockError, Lock>;
	/**
	 * Runs an effect while holding the Lock, and frees it after, however the
	 * effect ends. Fails with `LockTaken` when it is held, or with `wait`, once
	 * it stays held that long, trying again with backoff until then.
	 */
	readonly with: (
		...args: [...KeyArgs<K>, options?: WithOptions]
	) => <A, E, R>(
		effect: Effect.Effect<A, E, R>,
	) => Effect.Effect<A, E | LockTaken | LockError, R | Lock>;
}

const millisOf = (input: DurationInput, what: string) => {
	const millis = Duration.toMillis(Duration.fromInputUnsafe(input));
	if (!Number.isFinite(millis) || millis <= 0)
		throw new RangeError(`A Lock's ${what} has to be above zero and finite, got ${millis} ms`);
	return millis;
};

const FIRST_TRY_MILLIS = 25;
const MAX_TRY_MILLIS = 1_000;

/** In-process Locks on the Effect Clock. */
const memoryLocks = (): LockShape => {
	const held = new Map<string, { token: string; expiresAt: number }>();
	return {
		acquire: (key, token, ttlMillis) =>
			Effect.map(Clock.currentTimeMillis, (now) => {
				const current = held.get(key);
				if (current && current.expiresAt > now) return false;
				held.set(key, { token, expiresAt: now + ttlMillis });
				return true;
			}),
		release: (key, token) =>
			Effect.sync(() => {
				if (held.get(key)?.token === token) held.delete(key);
			}),
	};
};

/**
 * A key that one holder at a time owns until it releases it or its time
 * passes. It needs one source of truth, so it isn't on Kv: a Durable Object
 * per key on Cloudflare, the state database on Node, a conditional write on
 * the Kv table on AWS, memory in tests.
 *
 * ```ts
 * export const ShopSync = Lock.make("shop-sync", { key: Schema.String, ttl: "10 minutes" });
 * yield* ShopSync.with(shopId)(sync(shopId));
 * ```
 */
export class Lock extends Context.Service<Lock, LockShape>()("spacefn/Lock") {
	/** Declares a Lock once, by name; use it through the value this returns (ADR 0029). */
	static readonly make = <const Name extends string, K extends Schema.Top | undefined = undefined>(
		name: Name,
		options: LockOptions<K>,
	): LockDeclaration<Name, K> => {
		const ttl = Duration.fromInputUnsafe(options.ttl);
		const ttlMillis = millisOf(ttl, "ttl");
		const schema = options.key;
		const encode = schema
			? Schema.encodeSync(Schema.toCodecJson(schema) as unknown as Schema.Codec<unknown, unknown>)
			: undefined;
		const storeKey = (args: readonly unknown[]) => {
			if (!encode) return `lock:${name}`;
			const encoded = encode(args[0]);
			return `lock:${name}:${typeof encoded === "string" ? encoded : JSON.stringify(encoded)}`;
		};
		const arity = schema ? 1 : 0;

		const acquireAt = (key: string) =>
			Effect.gen(function* () {
				const token = crypto.randomUUID();
				const taken = yield* Lock.use((store) => store.acquire(key, token, ttlMillis));
				return taken ? Option.some({ token }) : Option.none();
			});
		const releaseAt = (key: string, token: string) =>
			Lock.use((store) => store.release(key, token));

		return {
			name,
			ttl,
			acquire: (...args) => Effect.suspend(() => acquireAt(storeKey(args))),
			release: (...args) => Effect.suspend(() => releaseAt(storeKey(args), args[arity] as string)),
			with:
				(...args) =>
				(effect) =>
					Effect.suspend(() => {
						const key = storeKey(args);
						const options = args[arity] as WithOptions | undefined;
						const waitMillis = options?.wait === undefined ? 0 : millisOf(options.wait, "wait");
						const take = Effect.gen(function* () {
							const deadline = (yield* Clock.currentTimeMillis) + waitMillis;
							let pause = FIRST_TRY_MILLIS;
							while (true) {
								const lock = yield* acquireAt(key);
								if (Option.isSome(lock)) return lock.value.token;
								const left = deadline - (yield* Clock.currentTimeMillis);
								if (left <= 0) return yield* new LockTaken({ lock: name });
								yield* Effect.sleep(Math.min(pause, left));
								pause = Math.min(pause * 2, MAX_TRY_MILLIS);
							}
						});
						return Effect.acquireUseRelease(
							take,
							() => effect,
							(token) =>
								releaseAt(key, token).pipe(
									Effect.catchCause((cause) =>
										Effect.logWarning(
											`The lock ${name} wasn't released; it frees in its ttl`,
											cause,
										),
									),
								),
						);
					}),
		};
	};

	/** In-process Locks on the Effect Clock. */
	static readonly memory: Layer.Layer<Lock> = Layer.sync(Lock, memoryLocks);
}
