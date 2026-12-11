// `Kv` from `spacefn`: values declared once with `Kv.make`, over the Platform's Kv.
import { Effect, Option, Schema } from "effect";

import { Kv as KvService, KvError, type KvSetOptions } from "./kv.ts";

export interface KvOptions<V extends Schema.Top, K extends Schema.Top | undefined = undefined> {
	/** The Schema of the key, for one value per key: a user's id, say. Without it, one value for the name. */
	readonly key?: K;
	/** The Schema of the value. It is stored as JSON through it. */
	readonly value: V;
}

/** The arguments that name one value of a declaration: its key, or none. */
type KeyArgs<K> = K extends Schema.Top ? [key: K["Type"]] : [];

/** Values of one Schema on Kv, declared with `Kv.make`. */
export interface KvDeclaration<Name extends string, A, K extends Schema.Top | undefined> {
	readonly name: Name;
	/**
	 * The value, if it's there and hasn't expired. One that no longer decodes
	 * (its Schema changed) fails with a `KvError`.
	 */
	readonly get: (...key: KeyArgs<K>) => Effect.Effect<Option.Option<A>, KvError, Kv>;
	/** Stores the value, for `ttl` if given: `yield* LastOpened.set(user.id, slug, { ttl: "30 days" })`. */
	readonly set: (
		...args: [...KeyArgs<K>, value: A, options?: KvSetOptions]
	) => Effect.Effect<void, KvError, Kv>;
	readonly delete: (...key: KeyArgs<K>) => Effect.Effect<void, KvError, Kv>;
}

/**
 * Values on the Kv Capability, declared once by name (ADR 0008): the Schema of
 * the value, and a `key` Schema for one value per key.
 *
 * ```ts
 * const LastOpened = Kv.make("workspaces:last", { key: Schema.Number, value: Schema.String });
 * yield* LastOpened.set(user.id, slug, { ttl: "30 days" });
 * const slug = yield* LastOpened.get(user.id); // Option<string>
 * ```
 */
export const make = <
	const Name extends string,
	V extends Schema.Top,
	K extends Schema.Top | undefined = undefined,
>(
	name: Name,
	options: KvOptions<V, K>,
): KvDeclaration<Name, V["Type"], K> => {
	type A = V["Type"];
	// Stored as JSON text, through the schema's JSON form: dates, Options and the like survive.
	const codec = Schema.fromJsonString(Schema.toCodecJson(options.value)) as unknown as Schema.Codec<
		A,
		string
	>;
	const decode = Schema.decodeEffect(codec);
	const encode = Schema.encodeEffect(codec);
	const encodeKey = options.key
		? Schema.encodeSync(
				Schema.toCodecJson(options.key) as unknown as Schema.Codec<unknown, unknown>,
			)
		: undefined;
	const arity = encodeKey ? 1 : 0;
	const at = (args: readonly unknown[]) => {
		if (!encodeKey) return `kv:${name}`;
		const encoded = encodeKey(args[0]);
		return `kv:${name}:${typeof encoded === "string" ? encoded : JSON.stringify(encoded)}`;
	};
	return {
		name,
		get: (...key) => {
			const stored = at(key);
			return Effect.flatMap(KvService.get(stored), (text) =>
				Option.isNone(text)
					? Effect.succeed(Option.none<A>())
					: decode(text.value).pipe(
							Effect.map(Option.some),
							Effect.mapError((cause) => new KvError({ operation: "get", key: stored, cause })),
						),
			);
		},
		set: (...args) =>
			encode(args[arity] as A).pipe(
				Effect.orDie,
				Effect.flatMap((json) =>
					KvService.set(at(args), json, args[arity + 1] as KvSetOptions | undefined),
				),
			),
		delete: (...key) => KvService.delete(at(key)),
	};
};

/** Typed values on the Platform's Kv: `Kv.make(name, { key, value })`. */
export const Kv = { make } as const;
/** The Kv Capability, as Effects that need it name it. */
export type Kv = KvService;
