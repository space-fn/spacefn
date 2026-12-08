import type { LocaleName } from "./lang.ts";

/**
 * Where a request's Locale comes from. `App.make({ locale: { from: [...] } })`
 * lists sources in order; the first that names a supported Locale wins, else
 * the default. Sources are plain data, so codegen writes them into the manifest.
 */

export type LocaleSource =
	/** The URL's first segment, `/fr/about`. The default Locale has none. */
	| { readonly kind: "path" }
	| { readonly kind: "query"; readonly name: string }
	| { readonly kind: "cookie"; readonly name: string }
	/** Without `name`, `Accept-Language`, by its weights. */
	| { readonly kind: "header"; readonly name?: string };

/** The cookie `Locale.switch` sets. */
export const LANG_COOKIE = "lang";

/** The App's Locales, for `Locale.url`: set where the App's Lang module loads. */
const app = {
	defaultLocale: undefined as string | undefined,
	locales: [] as readonly string[],
	pathPrefix: false,
};

/** Tells `Locale.url` and `Locale.switch` the App's Locales. The server and the browser entry call it. */
export const setAppLocales = (module: {
	readonly defaultLocale: string;
	readonly locales: readonly string[];
	/** Whether the App lists `Locale.path()`. */
	readonly pathPrefix?: boolean;
}): void => {
	app.defaultLocale = module.defaultLocale;
	app.locales = module.locales;
	app.pathPrefix = module.pathPrefix ?? false;
};

/** Whether the App lists `Locale.path()`, as `setAppLocales` was told. */
export const usesPathPrefix = (): boolean => app.pathPrefix;

/** `/fr/about?x` as `{ locale: "fr", rest: "/about?x" }`, when `fr` is one of `locales`. */
export const splitLocalePath = (
	url: string,
	locales: readonly string[],
): { readonly locale: string; readonly rest: string } | undefined => {
	const match = /^\/([^/?#]+)(.*)$/.exec(url);
	const locale = match && locales.find((tag) => tag === match[1]);
	if (!match || !locale) return undefined;
	const rest = match[2]!;
	return { locale, rest: rest.startsWith("/") ? rest : `/${rest}` };
};

/** Where a request's Locale comes from: `Locale`'s sources, which `Locale` in `lang.ts` adds to. */
export const LocaleSources = {
	/**
	 * The URL's first segment: `/fr/about` is `fr`, served as `/about`. The
	 * default Locale has no prefix; `/en/about` redirects to `/about`.
	 */
	path: (): LocaleSource => ({ kind: "path" }),
	/** `?lang=fr`, or the param named. */
	query: (name = "lang"): LocaleSource => ({ kind: "query", name }),
	/** The cookie `Locale.switch` sets, `lang`, or the one named. */
	cookie: (name = LANG_COOKIE): LocaleSource => ({ kind: "cookie", name }),
	/** `Accept-Language`, or the header named, e.g. one a proxy sets. */
	header: (name?: string): LocaleSource =>
		name === undefined ? { kind: "header" } : { kind: "header", name: name.toLowerCase() },
	/**
	 * `route` in `locale`, for `Locale.path()`: `Locale.url("/about", "fr")` is
	 * `/fr/about`, and the default Locale's is `/about`.
	 */
	url: (route: `/${string}`, locale: LocaleName): string => {
		const bare = splitLocalePath(route, app.locales)?.rest ?? route;
		if (locale === app.defaultLocale) return bare;
		return bare === "/" ? `/${locale as string}` : `/${locale as string}${bare}`;
	},
} as const;

/** When `App.make` lists none: what `Locale.switch` chose, else the browser's languages. */
export const DEFAULT_SOURCES: readonly LocaleSource[] = [
	LocaleSources.cookie(),
	LocaleSources.header(),
];

/** The parts of a request a source reads. */
export interface LocaleRequest {
	readonly url: string;
	readonly headers: Readonly<Record<string, string | undefined>>;
	readonly cookies: Readonly<Record<string, string | undefined>>;
}

/** `fr-CA,fr;q=0.9,en;q=0.5` as `["fr-CA", "fr", "en"]`, highest weight first. */
export const acceptedLanguages = (header: string | undefined): string[] =>
	(header ?? "")
		.split(",")
		.map((part, index) => {
			const [tag = "", ...params] = part.trim().split(";");
			const q = params.map((p) => /^\s*q=([\d.]+)\s*$/.exec(p)?.[1]).find(Boolean);
			return { tag: tag.trim(), weight: q === undefined ? 1 : Number(q), index };
		})
		.filter(({ tag, weight }) => tag !== "" && tag !== "*" && weight > 0)
		.sort((a, b) => b.weight - a.weight || a.index - b.index)
		.map(({ tag }) => tag);

/** The script a tag is written in, as CLDR's likely subtags give it: `zh-TW` is `Hant`. */
const scriptOf = (tag: string): string | undefined => {
	try {
		return new Intl.Locale(tag).maximize().script;
	} catch {
		return undefined;
	}
};

/**
 * The supported Locale `tag` asks for, ignoring case: itself, else the tag
 * with its last parts dropped one at a time (`zh-Hant-TW` gives `zh-Hant`,
 * `fr-CA` gives `fr`), else a Locale of the same language (`pt` gives
 * `pt-BR`), one in the same script first (`zh-TW` gives `zh-Hant`).
 */
export const matchLocale = (tag: string, supported: readonly string[]): string | undefined => {
	const parts = tag.toLowerCase().split("-");
	for (let length = parts.length; length > 0; length--) {
		const prefix = parts.slice(0, length).join("-");
		const found = supported.find((locale) => locale.toLowerCase() === prefix);
		if (found) return found;
	}
	const related = supported.filter((locale) => locale.toLowerCase().split("-")[0] === parts[0]);
	if (related.length < 2) return related[0];
	const script = scriptOf(tag);
	return related.find((locale) => scriptOf(locale) === script) ?? related[0];
};

const candidates = (
	source: LocaleSource,
	request: LocaleRequest,
	supported: readonly string[],
): string[] => {
	switch (source.kind) {
		case "path": {
			const split = splitLocalePath(new URL(request.url, "http://app").pathname, supported);
			return split ? [split.locale] : [];
		}
		case "query": {
			const value = new URL(request.url, "http://app").searchParams.get(source.name);
			return value ? [value] : [];
		}
		case "cookie": {
			const value = request.cookies[source.name];
			return value ? [value] : [];
		}
		case "header":
			return source.name === undefined
				? acceptedLanguages(request.headers["accept-language"])
				: (request.headers[source.name] ?? "")
						.split(",")
						.map((tag) => tag.trim())
						.filter(Boolean);
	}
};

/** The request's Locale: the first supported one its `sources` name, else `fallback`. */
export const resolveLocale = (
	request: LocaleRequest,
	sources: readonly LocaleSource[],
	supported: readonly string[],
	fallback: string,
): string => {
	for (const source of sources)
		for (const tag of candidates(source, request, supported)) {
			const locale = matchLocale(tag, supported);
			if (locale) return locale;
		}
	return fallback;
};

/** Where `locale`'s Translations come from, first to last: `fr-CA`, `fr`, then the default. */
export const fallbackChain = (locale: string, fallback: string): string[] => {
	const parts = locale.split("-");
	const chain = parts.map((_, i) => parts.slice(0, parts.length - i).join("-"));
	return [...new Set([...chain, fallback])];
};

const RTL = /^(ar|arc|ckb|dv|fa|he|ks|ku-arab|ps|sd|ug|ur|yi)(-|$)/i;

/** `rtl` for a Locale written right to left. */
export const directionOf = (locale: string): "ltr" | "rtl" => (RTL.test(locale) ? "rtl" : "ltr");
