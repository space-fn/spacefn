import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { Query as UiQuery, Route } from "effect/ui";
import { Html } from "effect/ui/html";

import { kitText } from "../../src/kit/lang.ts";
import { Translation, type LangModule } from "../../src/lang/lang.ts";
import { pageView } from "../../src/ui-internal.ts";
import { Page } from "../../src/ui/page.ts";
import { serve } from "../serve.ts";

const module: LangModule = {
	locales: ["en", "fr"],
	defaultLocale: "en",
	namespaces: {
		en: { common: async () => ({ default: { title: "Shop" } }) },
		fr: {
			common: async () => ({ default: { title: "Boutique" } }),
			kit: async () => ({ default: { "banner.dismiss": "Fermer" } }),
		},
	},
};

const t = Translation.load("common");

/** Answers after `ms`, so a component waiting on it draws after other requests have. */
const Slow = UiQuery.Service()("test/Slow", {
	args: Schema.Struct({ ms: Schema.Number }),
	success: Schema.String,
	error: Schema.Never,
	staleTime: "Infinity",
});

const Badge = Html.component({
	name: "Badge",
	props: Schema.Struct({ ms: Schema.Number }),
	model: Schema.Struct({}),
	message: Schema.Never,
	queries: { slow: { query: Slow, args: ($) => ({ ms: $.props.ms }) } },
}).make({
	init: () => ({}),
	update: ($) => $.model,
	view: (h) =>
		h.span(
			h.queries.slow._tag === "Success"
				? `badge[${t("common.title")}|${t.locale}|${kitText("banner.dismiss")}]`
				: "waiting",
		),
});

const Shop = Page.make({
	init: () => ({}),
	update: ($) => $.model,
	// The French Page's Badge is still waiting when the English Page is drawn and done.
	view: (h) =>
		h.div(h.p(t("common.title")), Badge(h, { props: { ms: t.locale === "fr" ? 150 : 5 } })),
});

const AppRoute = Route.union({ Shop: Route.make("/shop") });
const App = Html.component({
	name: "App",
	props: Schema.Struct({ route: AppRoute, locale: Schema.String }),
	model: Schema.Struct({}),
	message: Schema.Never,
}).make({
	init: () => ({}),
	update: ($) => $.model,
	view: (h) =>
		AppRoute.match(h.props.route, {
			Shop: (route) =>
				pageView(h, Shop, route, "shop", {
					locale: h.props.locale,
					namespaces: ["common", "kit"],
				}),
		}),
});

const ui = {
	pages: [{ path: "/shop" as const, params: [], file: "app/routes/shop.ts", tag: "Shop" }],
	module: { App, AppRoute, tags: () => "", pages: { Shop } },
};

const slow = Slow.toLayer(({ ms }) => Effect.as(Effect.sleep(ms), "ok"));

describe("two Pages drawn at once", () => {
	it("each keep their own Locale, in a component that draws late too", async () => {
		await using app = serve({ ui, lang: { module } }, slow);
		const french = app.fetch("/shop", { headers: { cookie: "lang=fr" } }).then((r) => r.text());
		await new Promise((resolve) => setTimeout(resolve, 30));
		// Kit drawn outside a Page meanwhile (a Datastar page) sees no Page's Locale.
		expect(kitText("banner.dismiss")).toBe("Dismiss");
		const en = await (await app.fetch("/shop")).text();
		expect(en).toContain("<p>Shop</p>");
		expect(en).toContain("badge[Shop|en|Dismiss]");
		const fr = await french;
		expect(fr).toContain("<p>Boutique</p>");
		expect(fr).toContain("badge[Boutique|fr|Fermer]");
	});
});
