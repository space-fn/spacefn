/**
 * The App's Lang files as `/__space/i18n` reads and writes them: what each
 * Locale lacks, and one Translation set in place.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { LangGap } from "spacefn/internal/kit";

const LOCALE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
const NAMESPACE = /^[a-z][a-z0-9-]*$/;
const KEY_PART = /^[A-Za-z0-9_-]+$/;
const UNSAFE = new Set(["__proto__", "constructor", "prototype"]);

type Flat = Record<string, string>;

const flatten = (value: unknown, into: Flat = {}, prefix = ""): Flat => {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return into;
	for (const [key, item] of Object.entries(value)) {
		const path = prefix ? `${prefix}.${key}` : key;
		if (typeof item === "string") into[path] = item;
		else flatten(item, into, path);
	}
	return into;
};

const readJson = (file: string): unknown => {
	try {
		return JSON.parse(readFileSync(file, "utf8"));
	} catch {
		return undefined;
	}
};

/** Each Locale's Namespaces under `langDir`, flattened. */
const readLang = (langDir: string): Record<string, Record<string, Flat>> => {
	if (!existsSync(langDir)) return {};
	const locales: Record<string, Record<string, Flat>> = {};
	for (const locale of readdirSync(langDir).filter((name) => LOCALE.test(name))) {
		const namespaces: Record<string, Flat> = {};
		for (const file of readdirSync(join(langDir, locale))) {
			const namespace = file.replace(/\.json$/, "");
			if (file.endsWith(".json") && NAMESPACE.test(namespace))
				namespaces[namespace] = flatten(readJson(join(langDir, locale, file)));
		}
		locales[locale] = namespaces;
	}
	return locales;
};

/**
 * The keys each Locale but `defaultLocale` lacks: every key of the default
 * Locale's Lang files, and of the Kit's words where it translates them.
 * Undefined when the App has no Lang files.
 */
export const langGaps = (
	langDir: string,
	defaultLocale: string,
	kit: Readonly<Flat>,
): { readonly locales: string[]; readonly gaps: LangGap[] } | undefined => {
	const all = readLang(langDir);
	const source = all[defaultLocale];
	if (!source) return undefined;
	const locales = Object.keys(all)
		.filter((locale) => locale !== defaultLocale)
		.sort();
	const gaps: LangGap[] = [];
	for (const locale of locales) {
		const own = all[locale]!;
		const wanted = { ...source, ...(own.kit ? { kit: { ...kit, ...source.kit } } : {}) };
		for (const [namespace, keys] of Object.entries(wanted).sort(([a], [b]) =>
			a.localeCompare(b, "en"),
		))
			for (const [key, text] of Object.entries(keys))
				if (own[namespace]?.[key] === undefined)
					gaps.push({ locale, namespace, key, source: text });
	}
	return { locales, gaps };
};

/** A Translation `/__space/i18n` saves, once its parts are checked. */
export interface LangEdit {
	readonly locale: string;
	readonly namespace: string;
	readonly key: string;
	readonly text: string;
}

/** `body` as a {@link LangEdit}, or undefined when any part isn't one. */
export const langEdit = (body: unknown): LangEdit | undefined => {
	if (typeof body !== "object" || body === null) return undefined;
	const { locale, namespace, key, text } = body as Record<string, unknown>;
	if (typeof locale !== "string" || !LOCALE.test(locale)) return undefined;
	if (typeof namespace !== "string" || !NAMESPACE.test(namespace)) return undefined;
	if (typeof key !== "string" || typeof text !== "string" || text === "") return undefined;
	const parts = key.split(".");
	if (!parts.every((part) => KEY_PART.test(part) && !UNSAFE.has(part))) return undefined;
	return { locale, namespace, key, text };
};

/**
 * Sets `edit.key` in `<langDir>/<locale>/<namespace>.json`, making the file
 * and any nested objects it needs. A key written flat, `"a.b"`, stays flat.
 * False when a part of the key already holds text.
 */
export const setTranslation = async (langDir: string, edit: LangEdit): Promise<boolean> => {
	const file = join(langDir, edit.locale, `${edit.namespace}.json`);
	const existing = existsSync(file) ? readJson(file) : {};
	const root = (
		typeof existing === "object" && existing !== null && !Array.isArray(existing) ? existing : {}
	) as Record<string, unknown>;
	// Only a missing key or a string is replaced: a nested group of keys stays as it is.
	const settable = (at: Record<string, unknown>, key: string) =>
		!Object.hasOwn(at, key) || typeof at[key] === "string";
	if (Object.hasOwn(root, edit.key)) {
		if (!settable(root, edit.key)) return false;
		root[edit.key] = edit.text;
	} else {
		const parts = edit.key.split(".");
		const last = parts.at(-1)!;
		let at = root;
		for (const part of parts.slice(0, -1)) {
			const next = Object.hasOwn(at, part) ? at[part] : (at[part] = {});
			if (typeof next !== "object" || next === null || Array.isArray(next)) return false;
			at = next as Record<string, unknown>;
		}
		if (!settable(at, last)) return false;
		at[last] = edit.text;
	}
	await mkdir(dirname(file), { recursive: true });
	await writeFile(file, `${JSON.stringify(root, null, "\t")}\n`);
	return true;
};
