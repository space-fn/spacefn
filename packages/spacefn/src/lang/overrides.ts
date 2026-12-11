/**
 * Overrides: Translations changed at runtime, without a deploy. Each Locale's
 * live on Kv as one JSON object by `namespace.key`, read at most every
 * {@link OVERRIDES_TTL} per server, and win over the Lang file's text.
 */
import { Clock, Effect, Option } from "effect";

import { SpaceError } from "../http/errors.ts";
import { Kv, type KvError } from "../services/kv.ts";
import { parse as parseMessage } from "./format.ts";

/** A Locale's Overrides, by `namespace.key`. */
export type Overrides = Readonly<Record<string, string>>;

/** How long a server keeps a Locale's Overrides before reading them again. */
export const OVERRIDES_TTL = 30_000;

/** Where the browser reads a Locale's Overrides. */
export const OVERRIDES_PATH = "/__space/lang";

export const overridesKey = (locale: string) => `lang:${locale}`;

/** Why `text` can't be a Translation, when its ICU syntax is wrong. */
const syntaxError = (text: string): string | undefined => {
	try {
		parseMessage(text);
		return undefined;
	} catch (error) {
		return error instanceof Error ? error.message : String(error);
	}
};

const parse = (value: string): Overrides => {
	try {
		const parsed: unknown = JSON.parse(value);
		return parsed && typeof parsed === "object" && !Array.isArray(parsed)
			? Object.fromEntries(
					Object.entries(parsed).filter(
						// One written past `setOverride` with bad syntax would throw as its Page draws.
						(entry): entry is [string, string] =>
							typeof entry[1] === "string" && syntaxError(entry[1]) === undefined,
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
 * Fails with a `LANG_OVERRIDE` SpaceError, storing nothing, when `text`
 * isn't a Translation `t` can draw (an unclosed `{`, a plural without `other`).
 */
export const setOverride = (
	locale: string,
	key: string,
	text: string | undefined,
): Effect.Effect<void, KvError | SpaceError, Kv> =>
	Effect.gen(function* () {
		const wrong = text === undefined ? undefined : syntaxError(text);
		if (wrong !== undefined)
			return yield* new SpaceError({
				code: "LANG_OVERRIDE",
				message: `The text for ${key} is not a Translation: ${wrong}`,
				hint: "Close each { with }, give a plural or select an other case, and write a literal brace as '{'.",
			});
		const { [key]: _, ...rest } = yield* read(locale);
		const next = text === undefined ? rest : { ...rest, [key]: text };
		yield* Object.keys(next).length === 0
			? Kv.delete(overridesKey(locale))
			: Kv.set(overridesKey(locale), JSON.stringify(next));
		cache.delete(locale);
	});
