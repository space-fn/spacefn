/**
 * The Query a Page loads its Namespaces with: on the server it runs during
 * the render, and its result goes to the browser with the rest of the state,
 * so hydration draws the same text. Navigation in the browser loads the next
 * Page's Namespaces as modules, and their Overrides from the server.
 */
import { Effect, Schema } from "effect";
import { Query as UiQuery } from "effect/ui";

import { loadMessages, type LangModule } from "../lang/lang.ts";
import { fallbackChain, setAppLocales } from "../lang/locale.ts";
import { OVERRIDES_PATH, type Overrides } from "../lang/overrides.ts";

export const LangQuery = UiQuery.Service()("spacefn/Lang", {
	args: Schema.Struct({ locale: Schema.String, namespaces: Schema.Array(Schema.String) }),
	success: Schema.Struct({
		locale: Schema.String,
		messages: Schema.Record(Schema.String, Schema.String),
	}),
	error: Schema.Never,
	staleTime: "Infinity",
});

/** The Overrides of each Locale a Locale falls back through, by Locale. */
export type LoadOverrides = (
	module: LangModule,
	locale: string,
) => Effect.Effect<Readonly<Record<string, Overrides>>>;

const fetched = new Map<string, Promise<Overrides>>();

/** In the browser: each Locale's Overrides from the server, once per page load. */
const fetchOverrides: LoadOverrides = (module, locale) =>
	Effect.promise(() =>
		Promise.all(
			fallbackChain(locale, module.defaultLocale).map(async (each) => {
				let overrides = fetched.get(each);
				if (!overrides)
					fetched.set(
						each,
						(overrides = fetch(`${OVERRIDES_PATH}/${encodeURIComponent(each)}`)
							.then((response) => (response.ok ? response.json() : {}))
							.catch(() => ({}))),
					);
				return [each, await overrides] as const;
			}),
		).then(Object.fromEntries),
	);

/** {@link LangQuery}, loading from the App's generated Lang module, with its Overrides. */
export const translationLayer = (module: LangModule, overrides: LoadOverrides = fetchOverrides) => {
	setAppLocales(module);
	return LangQuery.toLayer(({ locale, namespaces }) =>
		overrides(module, locale).pipe(
			Effect.flatMap((byLocale) =>
				Effect.promise(() => loadMessages(module, locale, namespaces, byLocale)),
			),
			Effect.map((messages) => ({ locale, messages })),
		),
	);
};
