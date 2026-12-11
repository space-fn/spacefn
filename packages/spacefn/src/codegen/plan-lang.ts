import { Effect } from "effect";

import { SpaceError } from "../http/errors.ts";
import { MessageSyntaxError, parse } from "../lang/format.ts";
import type { LocaleSource } from "../lang/locale.ts";

/** An App's Lang files, checked and flattened: what `.space/lang/` is written from. */
export interface PlannedLang {
	/** The Locale whose Lang files give the keys. */
	readonly default: string;
	/** Every Locale with a folder in `app/lang/`, the default first. */
	readonly locales: readonly string[];
	/** Each Locale's Namespaces: dotted key to Translation. Nested JSON objects become `a.b` keys. */
	readonly messages: Readonly<Record<string, Readonly<Record<string, Record<string, string>>>>>;
	/** Where a request's Locale comes from, from `App.make`. */
	readonly from?: readonly LocaleSource[];
}

/** `en`, `fr-CA`, `zh-Hant-TW`: a BCP 47 tag of language and optional subtags. */
export const LOCALE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
const NAMESPACE = /^[a-z][a-z0-9-]*$/;

const fail = (code: string, message: string, hint: string, file: string) =>
	Effect.fail(new SpaceError({ code, message, hint, file }));

/** `{ a: { b: "x" } }` as `{ "a.b": "x" }`; the first value that isn't text or an object is returned as an error. */
const flatten = (value: unknown, into: Record<string, string>, prefix = ""): string | undefined => {
	for (const [key, item] of Object.entries(value as object)) {
		const path = prefix ? `${prefix}.${key}` : key;
		if (typeof item === "string") into[path] = item;
		else if (typeof item === "object" && item !== null && !Array.isArray(item)) {
			const bad = flatten(item, into, path);
			if (bad) return bad;
		} else return path;
	}
	return undefined;
};

/**
 * Checks `app/lang/<locale>/<namespace>.json` (given as `files`, relative to
 * `app/lang/`). Nothing when the App has no Lang files.
 */
export const planLang = Effect.fnUntraced(function* (
	dir: string,
	files: Readonly<Record<string, string>>,
	defaultLocale = "en",
	from?: readonly LocaleSource[],
): Effect.fn.Return<PlannedLang | undefined, SpaceError> {
	if (Object.keys(files).length === 0) return undefined;
	const messages: Record<string, Record<string, Record<string, string>>> = {};
	for (const [path, source] of Object.entries(files)) {
		const file = `${dir}/lang/${path}`;
		const [locale, name, ...rest] = path.split("/");
		const namespace = name?.replace(/\.json$/, "");
		if (
			rest.length ||
			!name?.endsWith(".json") ||
			!LOCALE.test(locale!) ||
			!NAMESPACE.test(namespace!)
		)
			return yield* fail(
				"LANG_PATH",
				`${file} is not a Lang file`,
				`Lang files are ${dir}/lang/<locale>/<namespace>.json, e.g. ${dir}/lang/fr-CA/cart.json: a Locale like en or fr-CA, and a Namespace of lowercase letters, digits and -.`,
				file,
			);
		let json: unknown;
		try {
			json = JSON.parse(source);
		} catch (cause) {
			return yield* fail(
				"LANG_JSON",
				`${file} is not valid JSON: ${String(cause)}`,
				"Fix the JSON.",
				file,
			);
		}
		const flat: Record<string, string> = {};
		const bad =
			typeof json === "object" && json !== null && !Array.isArray(json) ? flatten(json, flat) : "";
		if (bad !== undefined)
			return yield* fail(
				"LANG_VALUE",
				bad ? `${file}: "${bad}" is not a Translation` : `${file} is not a JSON object`,
				'A Lang file is an object of keys to Translations, which may nest: { "title": "Cart", "empty": { "heading": "Nothing here" } }.',
				file,
			);
		for (const [key, text] of Object.entries(flat))
			try {
				parse(text);
			} catch (cause) {
				if (!(cause instanceof MessageSyntaxError)) throw cause;
				return yield* fail(
					"LANG_SYNTAX",
					`${file}: "${key}": ${cause.message}`,
					"Translations use {name}, {n, number}, {n, plural, one {# item} other {# items}} and {x, select, a {...} other {...}}. Quote a literal { with '{'.",
					file,
				);
			}
		(messages[locale!] ??= {})[namespace!] = flat;
	}
	if (!messages[defaultLocale])
		return yield* fail(
			"LANG_DEFAULT",
			`${dir}/lang/${defaultLocale}/ is missing`,
			`The default Locale's Lang files give every key. Add ${dir}/lang/${defaultLocale}/, or, on Cloudflare, set locale: { default } on App.make in infra/app.ts.`,
			`${dir}/lang`,
		);
	const others = Object.keys(messages)
		.filter((locale) => locale !== defaultLocale)
		.sort();
	return {
		default: defaultLocale,
		locales: [defaultLocale, ...others],
		messages,
		...(from ? { from } : {}),
	};
});
