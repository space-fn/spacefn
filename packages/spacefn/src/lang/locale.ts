/**
 * Where a request's Locale comes from. `App.make({ lang: { from: [...] } })`
 * lists sources in order; the first that names a supported Locale wins, else
 * the default. Sources are plain data, so codegen writes them into the manifest.
 */

export type LocaleSource =
	| { readonly kind: "query"; readonly name: string }
	| { readonly kind: "cookie"; readonly name: string }
	/** Without `name`, `Accept-Language`, by its weights. */
	| { readonly kind: "header"; readonly name?: string };

/** The cookie `Lang.switch` sets. */
export const LANG_COOKIE = "lang";

export const Locale = {
	/** `?lang=fr`, or the param named. */
	query: (name = "lang"): LocaleSource => ({ kind: "query", name }),
	/** The cookie `Lang.switch` sets, `lang`, or the one named. */
	cookie: (name = LANG_COOKIE): LocaleSource => ({ kind: "cookie", name }),
	/** `Accept-Language`, or the header named, e.g. one a proxy sets. */
	header: (name?: string): LocaleSource =>
		name === undefined ? { kind: "header" } : { kind: "header", name: name.toLowerCase() },
} as const;

/** When `App.make` lists none: what `Lang.switch` chose, else the browser's languages. */
export const DEFAULT_SOURCES: readonly LocaleSource[] = [Locale.cookie(), Locale.header()];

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

const candidates = (source: LocaleSource, request: LocaleRequest): string[] => {
	switch (source.kind) {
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
		for (const tag of candidates(source, request)) {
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
