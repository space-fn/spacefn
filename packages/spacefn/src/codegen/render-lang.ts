import { argumentsOf, parse } from "../lang/format.ts";
import type { PlannedLang } from "./plan-lang.ts";
import type { AppPlan } from "./plan.ts";
import { GENERATED } from "./render-manifest.ts";

const str = JSON.stringify;

const TYPES = { number: "number", string: "string", any: "string | number" } as const;

/** `{ "n": number }`: the arguments a Translation takes. */
const argumentsType = (text: string) => {
	const fields = [...argumentsOf(parse(text))].map(
		([name, type]) => `${str(name)}: ${TYPES[type]}`,
	);
	return fields.length ? `{ ${fields.join("; ")} }` : "{}";
};

const renderIndex = (lang: PlannedLang) => {
	const loaders = lang.locales.map((locale) => {
		const names = Object.keys(lang.messages[locale]!).sort();
		const entries = names.map((ns) => `${str(ns)}: () => import(${str(`./${locale}/${ns}.ts`)})`);
		return `\t${str(locale)}: { ${entries.join(", ")} },`;
	});
	const defaults = lang.messages[lang.default]!;
	const types = Object.keys(defaults)
		.sort()
		.map((ns) => {
			const keys = Object.entries(defaults[ns]!).map(
				([key, text]) => `\t\t${str(key)}: ${argumentsType(text)};`,
			);
			return `\t${str(ns)}: {\n${keys.join("\n")}\n\t};`;
		});
	return `${GENERATED}
/** The App's Locales, the default first. */
export const locales = ${str(lang.locales)} as const;
export type Locale = (typeof locales)[number];
export const defaultLocale = ${str(lang.default)};
${lang.from?.some((source) => source.kind === "path") ? "/** The App lists `Locale.path()`: Locales are URL prefixes. */\nexport const pathPrefix = true;\n" : ""}
/** Each Locale's Namespaces, each a module loaded when first needed. */
export const namespaces: Record<Locale, Record<string, () => Promise<{ default: Record<string, string> }>>> = {
${loaders.join("\n")}
};

/** Each Namespace's keys, from the default Locale's Lang files, and the arguments each Translation takes. */
export interface Translations {
${types.join("\n")}
}
`;
};

/** `.space/lang/`: each Lang file as a module, and an index of Locales, loaders and key types. */
export const renderLang = (plan: AppPlan): Record<string, string> => {
	const { lang } = plan;
	if (!lang) return {};
	const files: Record<string, string> = { "lang/index.ts": renderIndex(lang) };
	for (const locale of lang.locales)
		for (const [ns, messages] of Object.entries(lang.messages[locale]!))
			files[`lang/${locale}/${ns}.ts`] =
				`${GENERATED}\nexport default ${JSON.stringify(messages, null, "\t")};\n`;
	return files;
};

/**
 * Source of `.space/lang.d.ts`: adds the Apps' Translation keys and Locales to
 * `TranslationRegistry`, so `t` checks each key and its arguments. A Stack's Apps
 * share it, so with several, `t` takes any of their keys.
 */
export const renderTranslationRegistry = (plans: readonly AppPlan[]): string => {
	const index = plans
		.filter((plan) => plan.lang)
		.map((plan) => `import(${str(`./${plan.out ? `${plan.out}/` : ""}lang/index.ts`)})`);
	return [
		GENERATED,
		"export {};",
		"",
		'declare module "spacefn" {',
		index.length === 0
			? "\tinterface TranslationRegistry {}"
			: [
					"\tinterface TranslationRegistry {",
					`\t\treadonly translations: ${index.map((i) => `${i}.Translations`).join(" & ")};`,
					`\t\treadonly locale: ${index.map((i) => `${i}.Locale`).join(" | ")};`,
					"\t}",
				].join("\n"),
		"}",
		"",
	].join("\n");
};
