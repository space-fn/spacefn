/**
 * The Query a Page loads its Namespaces with: on the server it runs during
 * the render, and its result goes to the browser with the rest of the state,
 * so hydration draws the same text. Navigation in the browser loads the next
 * Page's Namespaces as modules.
 */
import { Effect, Schema } from "effect";
import { Query as UiQuery } from "effect/ui";

import { loadMessages, type LangModule } from "../lang/lang.ts";

export const LangQuery = UiQuery.Service()("spacefn/Lang", {
	args: Schema.Struct({ locale: Schema.String, namespaces: Schema.Array(Schema.String) }),
	success: Schema.Struct({
		locale: Schema.String,
		messages: Schema.Record(Schema.String, Schema.String),
	}),
	error: Schema.Never,
	staleTime: "Infinity",
});

/** {@link LangQuery}, loading from the App's generated Lang module. */
export const langLayer = (module: LangModule) =>
	LangQuery.toLayer(({ locale, namespaces }) =>
		Effect.promise(() => loadMessages(module, locale, namespaces)).pipe(
			Effect.map((messages) => ({ locale, messages })),
		),
	);
