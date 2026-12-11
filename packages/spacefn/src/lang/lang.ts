/**
 * Translations at runtime: the generated `.space/lang/index.ts` module, loading
 * a Locale's Namespaces with their fallbacks merged in, and `t`, which looks a
 * key up and formats it. Keys and their arguments are typed through
 * {@link TranslationRegistry}, which `space gen` fills in.
 */
import { Context, Effect, Option } from "effect";
import { HttpServerResponse } from "effect/http";

import type { Translations } from "../db/model/translated.ts";
import type { SpaceError } from "../http/errors.ts";
import type { Kv, KvError } from "../services/kv.ts";
import { activeLang, type LoadedLang, type Messages } from "./active.ts";
import { format, type Values } from "./format.ts";
import { fallbackChain, LANG_COOKIE, LocaleSources, usesPathPrefix } from "./locale.ts";
import { overridesOf, setOverride, type Overrides } from "./overrides.ts";

/** `.space/lang/index.ts`: the App's Locales and a loader per Locale and Namespace. */
export interface LangModule {
	readonly locales: readonly string[];
	readonly defaultLocale: string;
	/** Set when the App lists `Locale.path()`: Locales are URL prefixes. */
	readonly pathPrefix?: boolean;
	readonly namespaces: Readonly<
		Record<
			string,
			Readonly<
				Record<string, () => Promise<{ readonly default: Readonly<Record<string, string>> }>>
			>
		>
	>;
}

/**
 * `space gen` adds `translations` (each Namespace's keys and their arguments)
 * and `locale` (the App's Locales) to this, from the default Locale's Lang files.
 */
export interface TranslationRegistry {}

type Registered = TranslationRegistry extends { readonly translations: infer T }
	? T
	: Record<string, Record<string, Record<string, unknown>>>;

/** A Locale of the App, e.g. `"en" | "fr"`. */
export type LocaleName = TranslationRegistry extends { readonly locale: infer L } ? L : string;

/** The Namespaces every `t` has besides the ones it names. */
export type Always = Extract<"common" | "kit", keyof Registered>;

/** Every key of Namespaces `N`, as `t` takes it: `"cart.total"`. */
export type KeyOf<N extends keyof Registered> = {
	readonly [Ns in N]: `${Ns & string}.${Extract<keyof Registered[Ns], string>}`;
}[N];

type ArgsOf<K extends string> = K extends `${infer Ns}.${infer Key}`
	? Ns extends keyof Registered
		? Key extends keyof Registered[Ns]
			? Registered[Ns][Key]
			: never
		: never
	: never;

/** Looks up a key of Namespaces `N` in the Locale's Translations, and puts its arguments in. */
export interface Translate<N extends keyof Registered = keyof Registered> {
	<K extends KeyOf<N>>(
		key: K,
		...values: {} extends ArgsOf<K> ? [values?: ArgsOf<K>] : [values: ArgsOf<K>]
	): string;
	/** The Locale it translates to. */
	readonly locale: LocaleName;
}

/** `t` over `messages`. A key they lack shows as itself. */
export const translator = (messages: Messages, locale: string): Translate =>
	Object.assign(
		(key: string, values?: Values) => {
			const text = messages[key];
			return text === undefined ? key : format(text, values, locale);
		},
		{ locale },
	) as unknown as Translate;

const loaded = new WeakMap<LangModule, Map<string, Promise<Messages>>>();

/** One Locale's Namespace, keys prefixed with it; nothing when that Locale lacks it. */
const loadOne = (module: LangModule, locale: string, namespace: string): Promise<Messages> => {
	let cache = loaded.get(module);
	if (!cache) loaded.set(module, (cache = new Map()));
	const id = `${locale}/${namespace}`;
	let messages = cache.get(id);
	if (!messages) {
		const load = module.namespaces[locale]?.[namespace];
		messages = load
			? load().then(({ default: flat }) =>
					Object.fromEntries(
						Object.entries(flat).map(([key, text]) => [`${namespace}.${key}`, text]),
					),
				)
			: Promise.resolve({});
		cache.set(id, messages);
	}
	return messages;
};

/**
 * `locale`'s Translations of `namespaces`, each falling back to its language
 * and the default Locale's. A Locale's Overrides win over its own Lang files.
 */
export const loadMessages = async (
	module: LangModule,
	locale: string,
	namespaces: readonly string[],
	overrides: Readonly<Record<string, Overrides>> = {},
): Promise<Messages> => {
	const chain = fallbackChain(locale, module.defaultLocale).reverse();
	const files = await Promise.all(
		chain.map((each) => Promise.all(namespaces.map((ns) => loadOne(module, each, ns)))),
	);
	const loaded = new Set(namespaces);
	const ownOverrides = (each: string) =>
		Object.fromEntries(
			Object.entries(overrides[each] ?? {}).filter(([key]) =>
				loaded.has(key.slice(0, key.indexOf("."))),
			),
		);
	return Object.assign(
		{},
		...chain.flatMap((each, i) => [...files[i]!, ownOverrides(each)]),
	) as Messages;
};

/** The Overrides of `locale` and each Locale it falls back to, by Locale. */
export const chainOverrides = (
	module: LangModule,
	locale: string,
): Effect.Effect<Record<string, Overrides>> =>
	Effect.forEach(fallbackChain(locale, module.defaultLocale), (each) =>
		Effect.map(overridesOf(each), (overrides) => [each, overrides] as const),
	).pipe(Effect.map(Object.fromEntries));

/** The App's generated Lang module, when it has Lang files. */
export class LangModules extends Context.Service<LangModules, LangModule>()(
	"spacefn/LangModules",
) {}

/** The request's Locale, which the server chooses from the App's sources. */
export class CurrentLocale extends Context.Service<CurrentLocale, string>()(
	"spacefn/CurrentLocale",
) {}

/** With `Locale.path()`: the request's Locale prefix (`/fr`, `""` for the default Locale) and the App's Locales. */
export const CurrentLocalePath = Context.Reference<
	| {
			readonly prefix: string;
			readonly locales: readonly string[];
			readonly defaultLocale: string;
	  }
	| undefined
>("spacefn/CurrentLocalePath", { defaultValue: () => undefined });

const noLang = () =>
	Effect.die(
		new Error(
			"This App has no Lang files: add app/lang/<locale>/<namespace>.json, e.g. app/lang/en/common.json, and run space gen.",
		),
	);

const ALWAYS = ["common", "kit"];

export { setActiveLang, type LoadedLang, type Messages } from "./active.ts";

const translators = new WeakMap<LoadedLang, Translate>();

const activeTranslator = (): Translate => {
	const active = activeLang();
	let t = translators.get(active);
	if (!t) translators.set(active, (t = translator(active.messages, active.locale)));
	return t;
};

/** The App's default Locale: `en` when it has no Lang files. */
export const defaultLocale: Effect.Effect<string> = Effect.map(
	Effect.serviceOption(LangModules),
	Option.match({ onNone: () => "en", onSome: (module) => module.defaultLocale }),
);

/** The Locale this request chose, else the App's default (in a Job or schedule). */
const current: Effect.Effect<LocaleName> = Effect.gen(function* () {
	const chosen = yield* Effect.serviceOption(CurrentLocale);
	if (Option.isSome(chosen)) return chosen.value as LocaleName;
	return (yield* defaultLocale) as LocaleName;
});

/** `t` for Namespaces `N`, which also gives the request's `t` when yielded on the server. */
export type Loaded<N extends keyof Registered> = Translate<N | Always> & {
	[Symbol.iterator](): Effect.EffectIterator<Effect.Effect<Translate<N | Always>>>;
	/** On the server: `t` in `locale`, e.g. a mail's recipient's. */
	readonly in: (locale: LocaleName) => Effect.Effect<Translate<N | Always>>;
};

/** On the server: `t` for `namespaces`, plus `common` and `kit`, in the Locale `chosen` gives. */
const loadOn = <N extends keyof Registered>(
	namespaces: readonly N[],
	chosen: Effect.Effect<LocaleName>,
): Effect.Effect<Translate<N | Always>> =>
	Effect.gen(function* () {
		const module = yield* Effect.serviceOption(LangModules);
		if (Option.isNone(module)) return yield* noLang();
		const locale = (yield* chosen) as string;
		const overrides = yield* chainOverrides(module.value, locale);
		const messages = yield* Effect.promise(() =>
			loadMessages(
				module.value,
				locale,
				[...ALWAYS, ...(namespaces as readonly string[])],
				overrides,
			),
		);
		return translator(messages, locale) as Translate<N | Always>;
	});

/** Translations: `Translation.load` for `t`, `pick` for a Translated column, `override` without a deploy. */
export const Translation = {
	/**
	 * `t` for `namespaces`, plus `common` and `kit`. In a Page, call it at the
	 * top of the file: the Page loads them before it draws, in the request's
	 * Locale, and codegen reads the names from this call, so give them as
	 * string literals. On the server (Endpoints, Datastar pages, mail, Jobs),
	 * `yield*` it for the request's Locale, or `.in(locale)` for another.
	 *
	 * ```ts
	 * const t = Translation.load("cart");
	 * export default Page.make({ ..., view: (h) => h.h1(t("cart.title")) });
	 *
	 * const t = yield* Translation.load("emails");
	 * t("emails.welcome", { name: user.name });
	 * ```
	 */
	load: <const N extends keyof Registered>(...namespaces: readonly N[]): Loaded<N> => {
		const t = Object.defineProperty(
			(key: string, values?: Values) =>
				(activeTranslator() as unknown as (k: string, v?: Values) => string)(key, values),
			"locale",
			{ get: () => activeLang().locale },
		);
		const onServer = loadOn(namespaces, current);
		return Object.assign(t, {
			[Symbol.iterator]: () => onServer[Symbol.iterator](),
			in: (locale: LocaleName) => loadOn(namespaces, Effect.succeed(locale)),
		}) as unknown as Loaded<N>;
	},
	/**
	 * A Translated column's value in this request's Locale, else the Locale it
	 * falls back to, else the default Locale's.
	 *
	 * ```ts
	 * const name = yield* Translation.pick(product.name);
	 * ```
	 */
	pick: <A>(translations: Translations<A>): Effect.Effect<A> =>
		Effect.gen(function* () {
			const values = translations as Readonly<Record<string, A | undefined>>;
			const locale = (yield* current) as string;
			for (const each of fallbackChain(locale, yield* defaultLocale))
				if (values[each] !== undefined) return values[each];
			return Object.values(values)[0] as A;
		}),
	/**
	 * Changes a Translation without a deploy: `text` takes the place of the
	 * Lang file's for `key` in `locale`; `undefined` drops the Override. Every
	 * server sees it within 30 seconds.
	 *
	 * ```ts
	 * yield* Translation.override("fr", "cart.title", "Votre panier");
	 * ```
	 */
	override: (
		locale: LocaleName,
		key: KeyOf<keyof Registered>,
		text: string | undefined,
	): Effect.Effect<void, KvError | SpaceError, Kv> => setOverride(locale as string, key, text),
} as const;

/** Locales: where a request's comes from, the one it chose, and switching it. */
export const Locale = {
	...LocaleSources,
	/** The Locale this request chose, else the App's default (in a Job or schedule). */
	current,
	/**
	 * On the server: `response`, with the `lang` cookie that makes `locale` stick,
	 * as `Locale.switch` does in the browser. For an Endpoint a link or form goes to:
	 *
	 * ```ts
	 * // app/routes/locale/[locale].ts
	 * export default Endpoint.get({
	 * 	params: { locale: Schema.Literals(locales) },
	 * 	access: "anyone",
	 * }).handle(({ params }) => Effect.succeed(Locale.remember(redirect("/"), params.locale)));
	 * ```
	 */
	remember: (
		response: HttpServerResponse.HttpServerResponse,
		locale: LocaleName,
	): HttpServerResponse.HttpServerResponse =>
		HttpServerResponse.setCookieUnsafe(response, LANG_COOKIE, locale as string, {
			path: "/",
			sameSite: "lax",
			maxAge: "365 days",
		}),
	/**
	 * In the browser: makes `locale` stick, in the `lang` cookie, and reloads the
	 * page in it. With `Locale.path()`, it goes to the page's URL in `locale`.
	 */
	switch: (locale: LocaleName): void => {
		const secure = location.protocol === "https:" ? "; secure" : "";
		document.cookie = `${LANG_COOKIE}=${encodeURIComponent(locale as string)}; path=/; max-age=31536000; samesite=lax${secure}`;
		if (usesPathPrefix())
			location.assign(
				LocaleSources.url(
					`${location.pathname}${location.search}${location.hash}` as `/${string}`,
					locale,
				),
			);
		else location.reload();
	},
} as const;
