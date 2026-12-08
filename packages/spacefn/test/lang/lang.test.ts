import { describe, expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { TestClock } from "effect/testing";

import { Endpoint } from "../../src/http/route.ts";
import {
	CurrentLocale,
	LangModules,
	loadMessages,
	Locale,
	Translation,
	type LangModule,
} from "../../src/lang/lang.ts";
import type { LocaleSource } from "../../src/lang/locale.ts";
import { Kv } from "../../src/services/kv.ts";
import { serve } from "../serve.ts";

const module: LangModule = {
	locales: ["en", "fr", "fr-CA"],
	defaultLocale: "en",
	namespaces: {
		en: {
			common: async () => ({ default: { title: "Shop", bye: "Bye" } }),
			kit: async () => ({ default: { close: "Close" } }),
			cart: async () => ({ default: { items: "{n, plural, one {# item} other {# items}}" } }),
		},
		fr: {
			common: async () => ({ default: { title: "Boutique" } }),
			cart: async () => ({ default: { items: "{n, plural, one {# article} other {# articles}}" } }),
		},
		"fr-CA": { common: async () => ({ default: { title: "Magasin" } }) },
	},
};

describe("loadMessages", () => {
	it("merges a Locale over its language and the default", async () => {
		const messages = await loadMessages(module, "fr-CA", ["common", "cart"]);
		expect(messages).toEqual({
			"common.title": "Magasin",
			"common.bye": "Bye",
			"cart.items": "{n, plural, one {# article} other {# articles}}",
		});
	});
});

describe("Translation.load on the server", () => {
	const t = (locale?: string) => {
		let effect = Effect.gen(function* () {
			return yield* Translation.load("cart");
		}).pipe(Effect.provideService(LangModules, module));
		if (locale) effect = effect.pipe(Effect.provideService(CurrentLocale, locale));
		return Effect.runPromise(effect);
	};

	it("translates in the request's Locale, with common and kit", async () => {
		const fr = await t("fr");
		expect(fr.locale).toBe("fr");
		expect(fr("cart.items", { n: 2 })).toBe("2 articles");
		expect(fr("kit.close")).toBe("Close");
		expect(fr("cart.missing")).toBe("cart.missing");
	});

	it("uses the default Locale outside a request, or the one named", async () => {
		expect((await t()).locale).toBe("en");
		const named = await Effect.runPromise(
			Translation.load("cart").in("fr").pipe(Effect.provideService(LangModules, module)),
		);
		expect(named("common.title")).toBe("Boutique");
	});
});

describe("Overrides", () => {
	it.effect("take the Lang file's place in their Locale and the Locales falling back to it", () =>
		Effect.gen(function* () {
			const t = (locale: string) => Translation.load("cart").in(locale);
			yield* Translation.override("fr", "cart.items", "{n} dans le panier");
			yield* Translation.override("en", "common.title", "Store");
			expect((yield* t("fr"))("cart.items", { n: 2 })).toBe("2 dans le panier");
			expect((yield* t("fr-CA"))("cart.items", { n: 2 })).toBe("2 dans le panier");
			// The default Locale's Override doesn't hide a Lang file of a closer Locale.
			expect((yield* t("fr"))("common.title")).toBe("Boutique");
			expect((yield* t("en"))("common.title")).toBe("Store");
			yield* Translation.override("fr", "cart.items", undefined);
			expect((yield* t("fr"))("cart.items", { n: 2 })).toBe("2 articles");
			expect(yield* Kv.get("lang:fr")).toEqual(Option.none());
		}).pipe(Effect.provideService(LangModules, module), Effect.provide(Kv.memory)),
	);
});

describe("an Override with bad syntax", () => {
	const t = Translation.load("cart").in("fr");

	it.effect("is refused, and the Translation stays as it was", () =>
		Effect.gen(function* () {
			yield* Translation.override("fr", "cart.items", "{n} dans le panier");
			for (const text of ["{n dans le panier", "{n, plural, one {un}}", "oops }"]) {
				const error = yield* Effect.flip(Translation.override("fr", "cart.items", text));
				expect(error).toMatchObject({ _tag: "SpaceError", code: "LANG_OVERRIDE" });
			}
			expect((yield* t)("cart.items", { n: 2 })).toBe("2 dans le panier");
		}).pipe(Effect.provideService(LangModules, module), Effect.provide(Kv.memory)),
	);

	it.effect("already on Kv is left out, so the Lang file's text shows", () =>
		Effect.gen(function* () {
			yield* Kv.set(
				"lang:fr",
				JSON.stringify({ "cart.items": "{n dans le panier", "common.title": "Magasin" }),
			);
			// Past what this server remembers of the Locale's Overrides.
			yield* TestClock.adjust("31 seconds");
			const translate = yield* t;
			expect(translate("cart.items", { n: 2 })).toBe("2 articles");
			expect(translate("common.title")).toBe("Magasin");
		}).pipe(Effect.provideService(LangModules, module), Effect.provide(Kv.memory)),
	);
});

describe("a request's Locale", () => {
	const app = (from?: readonly LocaleSource[]) =>
		serve({
			routes: [
				{
					path: "/title",
					params: [],
					file: "app/routes/title.ts",
					module: {
						default: Endpoint.get({ access: "anyone" }).handle(() =>
							Effect.map(
								Effect.gen(function* () {
									return yield* Translation.load();
								}),
								(t) => `${t.locale}: ${t("common.title")}`,
							),
						),
					},
				},
			],
			lang: { module, ...(from ? { from } : {}) },
		});

	it("comes from the lang cookie, then Accept-Language, by default", async () => {
		await using served = app();
		const text = (headers: Record<string, string>) =>
			served.fetch("/title", { headers }).then((response) => response.text());
		expect(await text({ cookie: "lang=fr", "accept-language": "en" })).toBe("fr: Boutique");
		expect(await text({ "accept-language": "fr-CA, fr;q=0.9" })).toBe("fr-CA: Magasin");
		expect(await text({})).toBe("en: Shop");
	});

	it("comes from the sources App.make lists", async () => {
		await using served = app([Locale.query()]);
		const text = (path: string) =>
			served.fetch(path, { headers: { cookie: "lang=fr" } }).then((r) => r.text());
		expect(await text("/title?lang=fr-CA")).toBe("fr-CA: Magasin");
		expect(await text("/title")).toBe("en: Shop");
	});

	it("comes from the URL prefix with Locale.path(), which is taken off before routing", async () => {
		await using served = app([Locale.path(), Locale.cookie()]);
		const text = (path: string, headers: Record<string, string> = {}) =>
			served.fetch(path, { headers }).then((r) => r.text());
		expect(await text("/fr/title")).toBe("fr: Boutique");
		expect(await text("/fr-CA/title?x=1")).toBe("fr-CA: Magasin");
		expect(await text("/title", { cookie: "lang=fr" })).toBe("fr: Boutique");
		expect(await text("/title")).toBe("en: Shop");
		expect((await served.fetch("/de/title")).status).toBe(404);
	});

	it("redirects the default Locale's prefixed URL to the bare one", async () => {
		await using served = app([Locale.path()]);
		const response = await served.fetch("/en/title?x=1", { redirect: "manual" });
		expect(response.status).toBe(301);
		expect(response.headers.get("location")).toBe("/title?x=1");
	});

	it("keeps the URL as it is without Locale.path()", async () => {
		await using served = app([Locale.cookie()]);
		expect((await served.fetch("/fr/title")).status).toBe(404);
	});
});
