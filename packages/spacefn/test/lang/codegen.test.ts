import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { planApp } from "../../src/codegen/plan.ts";
import { renderApp } from "../../src/codegen/render.ts";
import { appConfig, stackConfig, tree } from "../codegen-fixtures.ts";

const plan = (
	lang: Record<string, string>,
	app = appConfig(),
	pages: Record<string, string> = {},
) => Effect.runSync(planApp(withPages(lang, pages), app, stackConfig([app]), "dev"));
const errorOf = (
	lang: Record<string, string>,
	app = appConfig(),
	pages: Record<string, string> = {},
) => Effect.runSync(Effect.flip(planApp(withPages(lang, pages), app, stackConfig([app]), "dev")));
const withPages = (lang: Record<string, string>, pages: Record<string, string>) =>
	tree({ lang, routes: Object.keys(pages), routeSources: pages });
const page = (load: string) =>
	`import { Page } from "spacefn/ui";\nconst t = ${load};\nexport default Page.make({});`;

describe("Translation codegen", () => {
	const files = {
		"en/common.json":
			'{"title":"Shop","cart":{"items":"{n, plural, one {# item} other {# items}}"}}',
		"en/checkout.json": '{"hello":"Hi {name}, {role, select, admin {boss} other {friend}}"}',
		"fr/common.json": '{"title":"Boutique"}',
	};

	it("compiles each Lang file to a module and types keys from the default Locale", () => {
		const out = renderApp([plan(files)]);
		expect(out["lang/en/common.ts"]).toContain('"cart.items": "{n, plural');
		expect(out["lang/fr/common.ts"]).toContain('"title": "Boutique"');
		const index = out["lang/index.ts"]!;
		expect(index).toContain('export const locales = ["en","fr"] as const;');
		expect(index).toContain('"fr": { "common": () => import("./fr/common.ts") },');
		expect(index).toContain('"cart.items": { "n": number };');
		expect(index).toContain('"hello": { "name": string | number; "role": string };');
		expect(index).toContain('"title": {};');
	});

	it("lists the Lang module and Locale sources in the manifest, and types t's keys", () => {
		const app = appConfig({ lang: { from: [{ kind: "query", name: "lang" }] } });
		const out = renderApp([plan(files, app)]);
		expect(out["manifest.ts"]).toContain('import * as lang from "./lang/index.ts";');
		expect(out["manifest.ts"]).toContain(
			'lang: { from: [{"kind":"query","name":"lang"}], module: lang },',
		);
		expect(out["lang.d.ts"]).toContain(
			'readonly translations: import("./lang/index.ts").Translations;',
		);
	});

	it("routes the browser under the Locale prefix with Locale.path()", () => {
		const pages = { "index.ts": page("1") };
		const prefixed = renderApp([
			plan(files, appConfig({ lang: { from: [{ kind: "path" }] } }), pages),
		]);
		expect(prefixed["lang/index.ts"]).toContain("export const pathPrefix = true;");
		expect(prefixed["ui/client.ts"]).toContain(
			"BrowserRouter.layer({ routes: AppRoute, base: (segment) => lang.locales.some((locale) => locale === segment) })",
		);
		const bare = renderApp([plan(files, appConfig(), pages)]);
		expect(bare["lang/index.ts"]).not.toContain("pathPrefix");
		expect(bare["ui/client.ts"]).toContain("BrowserRouter.layer({ routes: AppRoute })");
	});

	it("writes nothing for an App without Lang files", () => {
		const out = renderApp([plan({})]);
		expect(Object.keys(out).some((file) => file.startsWith("lang/"))).toBe(false);
		expect(out["manifest.ts"]).not.toContain("lang:");
		expect(out["lang.d.ts"]).toContain("interface TranslationRegistry {}");
	});

	it("uses the default Locale from App.make", () => {
		const result = plan(files, appConfig({ lang: { default: "fr" } }));
		expect(result.lang?.locales).toEqual(["fr", "en"]);
		expect(errorOf(files, appConfig({ lang: { default: "de" } })).code).toBe("LANG_DEFAULT");
	});

	it("loads each Page's Namespaces, with common and kit, in the request's Locale", () => {
		const pages = {
			"cart.ts": page("Translation.load(\"checkout\", 'common')"),
			"index.ts": page("1"),
		};
		const out = renderApp([plan(files, appConfig(), pages)]);
		expect(out["ui/app.ts"]).toContain(
			'pageView(h, Page1, route, AppRoute.printPath(route), { locale: h.props.locale, namespaces: ["common","kit","checkout"] })',
		);
		expect(out["ui/app.ts"]).toContain("locale: Schema.String");
		expect(out["ui/client.ts"]).toContain("translationLayer(lang)");
		expect(errorOf(files, appConfig(), { "cart.ts": page('Translation.load("cart")') }).code).toBe(
			"LANG_NAMESPACE",
		);
		expect(errorOf({}, appConfig(), { "cart.ts": page('Translation.load("cart")') }).code).toBe(
			"LANG_NAMESPACE",
		);
	});

	it("rejects a misplaced file, bad JSON, a non-text value and a malformed Translation", () => {
		expect(errorOf({ "en.json": "{}" }).code).toBe("LANG_PATH");
		expect(errorOf({ "en/Cart.json": "{}" }).code).toBe("LANG_PATH");
		expect(errorOf({ "en/cart.json": "{" }).code).toBe("LANG_JSON");
		expect(errorOf({ "en/cart.json": '{"n": 1}' }).message).toContain('"n" is not a Translation');
		expect(errorOf({ "en/cart.json": "[]" }).code).toBe("LANG_VALUE");
		const syntax = errorOf({ "en/cart.json": '{"n":"{n, plural, one {x}}"}' });
		expect(syntax.code).toBe("LANG_SYNTAX");
		expect(syntax.file).toBe("app/lang/en/cart.json");
	});
});
