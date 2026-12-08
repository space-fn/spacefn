import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";
import { Route } from "effect/ui";
import { Html } from "effect/ui/html";

import { localeAttributes } from "../../src/http/ui.ts";
import { Lang, type LangModule } from "../../src/lang/lang.ts";
import { Locale } from "../../src/lang/locale.ts";
import { Kv } from "../../src/services/kv.ts";
import { pageView } from "../../src/ui.ts";
import { Page } from "../../src/ui/page.ts";
import { serve } from "../serve.ts";

const module: LangModule = {
	locales: ["en", "fr"],
	defaultLocale: "en",
	namespaces: {
		en: {
			common: async () => ({ default: { title: "Shop" } }),
			cart: async () => ({ default: { items: "{n, plural, one {# item} other {# items}}" } }),
		},
		fr: {
			common: async () => ({ default: { title: "Boutique" } }),
			cart: async () => ({ default: { items: "{n, plural, one {# article} other {# articles}}" } }),
		},
	},
};

const t = Lang.load("cart");

const Badge = Html.component({
	name: "Badge",
	props: Schema.Struct({}),
	model: Schema.Struct({}),
	message: Schema.Never,
}).make({
	init: () => ({}),
	update: ($) => $.model,
	view: (h) => h.span(t("common.title")),
});

const Cart = Page.make({
	init: () => ({}),
	update: ($) => $.model,
	view: (h) =>
		h.div(
			h.p(t("cart.items", { n: 2 })),
			Badge(h, {}),
			h.a.attr("href", AppRoute.Cart.href()).children("Cart"),
		),
});

const AppRoute = Route.union({ Cart: Route.make("/cart") });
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
			Cart: (route) =>
				pageView(h, Cart, route, "cart", {
					locale: h.props.locale,
					namespaces: ["common", "kit", "cart"],
				}),
		}),
});

const ui = {
	pages: [{ path: "/cart" as const, params: [], file: "app/routes/cart.ts", tag: "Cart" }],
	module: { App, AppRoute, tags: () => "", pages: { Cart } },
};

describe("a Page's Translations", () => {
	it("draws the Page and its components in the request's Locale", async () => {
		await using app = serve({ ui, lang: { module } });
		const fr = await (await app.fetch("/cart", { headers: { cookie: "lang=fr" } })).text();
		expect(fr).toContain('<html lang="fr" dir="ltr"');
		expect(fr).toContain("<p>2 articles</p>");
		expect(fr).toContain("<span>Boutique</span>");
		// The browser hydrates from the same Translations.
		expect(fr).toContain("# article");
		const en = await (await app.fetch("/cart")).text();
		expect(en).toContain('<html lang="en" dir="ltr"');
		expect(en).toContain("<p>2 items</p>");
	});

	it("draws a Page's Overrides, and serves each Locale's to the browser", async () => {
		const kv = Layer.effect(
			Kv,
			Effect.tap(Effect.service(Kv), (kv) => kv.set("lang:fr", '{"cart.items":"{n} au panier"}')),
		).pipe(Layer.provide(Kv.memory));
		await using app = serve({ ui, lang: { module } }, kv);
		const page = await (await app.fetch("/cart", { headers: { cookie: "lang=fr" } })).text();
		expect(page).toContain("<p>2 au panier</p>");
		const overrides = await app.fetch("/__space/lang/fr");
		expect(await overrides.json()).toEqual({ "cart.items": "{n} au panier" });
		expect(overrides.headers.get("cache-control")).toBe("public, max-age=30");
		expect((await app.fetch("/__space/lang/xx")).status).toBe(404);
		expect((await app.fetch("/__space/lang/%E0")).status).toBe(404);
	});
});

describe("a Page with Locale.path()", () => {
	it("serves the Locale's URL, prints its links under the prefix and lists the alternates", async () => {
		await using app = serve({ ui, lang: { module, from: [Locale.path()] } });
		const fr = await (await app.fetch("/fr/cart", { headers: { host: "shop.test" } })).text();
		expect(fr).toContain('<html lang="fr" dir="ltr"');
		expect(fr).toContain("<p>2 articles</p>");
		expect(fr).toContain('<a href="/fr/cart">');
		expect(fr).toContain('<link rel="alternate" hreflang="en" href="http://shop.test/cart">');
		expect(fr).toContain('<link rel="alternate" hreflang="fr" href="http://shop.test/fr/cart">');
		expect(fr).toContain(
			'<link rel="alternate" hreflang="x-default" href="http://shop.test/cart">',
		);
		const en = await (await app.fetch("/cart")).text();
		expect(en).toContain("<p>2 items</p>");
		expect(en).toContain('<a href="/cart">');
		const redirected = await app.fetch("/en/cart", { redirect: "manual" });
		expect(redirected.status).toBe(301);
		expect(redirected.headers.get("location")).toBe("/cart");
	});

	it("leaves links bare without it", async () => {
		await using app = serve({ ui, lang: { module } });
		const page = await (await app.fetch("/cart")).text();
		expect(page).toContain('<a href="/cart">');
		expect(page).not.toContain("hreflang");
	});
});

describe("localeAttributes", () => {
	it("puts the request's Locale over the head's lang and dir", () => {
		expect(localeAttributes('lang="en" dir="ltr" class="dark"', "ar")).toBe(
			'lang="ar" dir="rtl" class="dark"',
		);
	});

	it("keeps the head's lang without Lang files, and says en when there's none", () => {
		expect(localeAttributes('lang="de"', undefined)).toBe('lang="de"');
		expect(localeAttributes("", undefined)).toBe('lang="en" dir="ltr"');
	});
});
