/**
 * Overrides: Translations changed at runtime, without a deploy. Each Locale's
 * live on Kv as one JSON object by `namespace.key`, read at most every
 * {@link OVERRIDES_TTL} per server, and win over the Lang file's text.
 */
import { Clock, Effect, Option } from "effect";

import { Kv, type KvError } from "../services/kv.ts";

/** A Locale's Overrides, by `namespace.key`. */
export type Overrides = Readonly<Record<string, string>>;

/** How long a server keeps a Locale's Overrides before reading them again. */
export const OVERRIDES_TTL = 30_000;

/** Where the browser reads a Locale's Overrides. */
export const OVERRIDES_PATH = "/__space/lang";

export const overridesKey = (locale: string) => `lang:${locale}`;

const parse = (value: string): Overrides => {
	try {
		const parsed: unknown = JSON.parse(value);
		return parsed && typeof parsed === "object" && !Array.isArray(parsed)
			? Object.fromEntries(
					Object.entries(parsed).filter(
						(entry): entry is [string, string] => typeof entry[1] === "string",
					),
				)
			: {};
	} catch {
		return {};
	}
};

const read = (locale: string): Effect.Effect<Overrides, KvError, Kv> =>
	Kv.get(overridesKey(locale)).pipe(
		Effect.map(Option.match({ onNone: () => ({}), onSome: parse })),
	);

const cache = new Map<string, { readonly at: number; readonly overrides: Overrides }>();

/**
 * `locale`'s Overrides, cached for {@link OVERRIDES_TTL}. None without Kv, and
 * none when Kv fails: the Lang files' text still shows.
 */
export const overridesOf = (locale: string): Effect.Effect<Overrides> =>
	Effect.gen(function* () {
		const kv = yield* Effect.serviceOption(Kv);
		if (Option.isNone(kv)) return {};
		const now = yield* Clock.currentTimeMillis;
		const cached = cache.get(locale);
		if (cached && now - cached.at < OVERRIDES_TTL) return cached.overrides;
		const overrides = yield* read(locale).pipe(
			Effect.provideService(Kv, kv.value),
			Effect.tapError((error) => Effect.logWarning("Lang Overrides unreadable", error)),
			Effect.orElseSucceed(() => cached?.overrides ?? {}),
		);
		cache.set(locale, { at: now, overrides });
		return overrides;
	});

/**
 * Sets `key` (`"cart.title"`) to `text` in `locale`, or drops its Override
 * when `text` is undefined. Other servers see it within {@link OVERRIDES_TTL}.
 */
export const setOverride = (
	locale: string,
	key: string,
	text: string | undefined,
): Effect.Effect<void, KvError, Kv> =>
	Effect.gen(function* () {
		const { [key]: _, ...rest } = yield* read(locale);
		const next = text === undefined ? rest : { ...rest, [key]: text };
		yield* Object.keys(next).length === 0
			? Kv.delete(overridesKey(locale))
			: Kv.set(overridesKey(locale), JSON.stringify(next));
		cache.delete(locale);
	});
