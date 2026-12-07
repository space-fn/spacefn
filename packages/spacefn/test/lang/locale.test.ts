import { HttpServerResponse } from "effect/http";
import { describe, expect, it } from "vitest";

import { redirect } from "../../src/http/respond.ts";
import { Lang } from "../../src/lang/lang.ts";
import {
	acceptedLanguages,
	DEFAULT_SOURCES,
	directionOf,
	fallbackChain,
	Locale,
	matchLocale,
	resolveLocale,
	type LocaleRequest,
} from "../../src/lang/locale.ts";

const request = (parts: Partial<LocaleRequest> = {}): LocaleRequest => ({
	url: "/",
	headers: {},
	cookies: {},
	...parts,
});
const supported = ["en", "fr", "pt-BR"];
const resolve = (req: LocaleRequest, sources = DEFAULT_SOURCES) =>
	resolveLocale(req, sources, supported, "en");

describe("resolveLocale", () => {
	it("takes the first source that names a supported Locale", () => {
		const req = request({
			url: "/?lang=de",
			cookies: { lang: "fr" },
			headers: { "accept-language": "pt-BR" },
		});
		expect(resolve(req, [Locale.query(), Locale.cookie(), Locale.header()])).toBe("fr");
		expect(resolve(req, [Locale.header(), Locale.cookie()])).toBe("pt-BR");
	});

	it("reads Accept-Language by weight and matches a region to its language", () => {
		expect(acceptedLanguages("de;q=0.2, fr-CA, en;q=0.8, *")).toEqual(["fr-CA", "en", "de"]);
		expect(resolve(request({ headers: { "accept-language": "de, fr-CA;q=0.9" } }))).toBe("fr");
		expect(resolve(request({ headers: { "accept-language": "PT-br" } }))).toBe("pt-BR");
	});

	it("matches a tag to the nearest supported Locale of its language", () => {
		const chinese = ["en", "zh-Hans", "zh-Hant"];
		expect(matchLocale("zh-Hant-TW", chinese)).toBe("zh-Hant");
		expect(matchLocale("zh-TW", chinese)).toBe("zh-Hant");
		expect(matchLocale("zh-CN", chinese)).toBe("zh-Hans");
		expect(matchLocale("zh", chinese)).toBe("zh-Hans");
		expect(matchLocale("pt", ["en", "pt-BR"])).toBe("pt-BR");
		expect(matchLocale("en-GB", ["fr", "en-US"])).toBe("en-US");
		expect(matchLocale("de", ["en", "pt-BR"])).toBeUndefined();
		expect(matchLocale("not a tag", ["en", "no-NO", "no"])).toBeUndefined();
	});

	it("reads a named header and falls back to the default", () => {
		expect(resolve(request({ headers: { "x-locale": "fr" } }), [Locale.header("X-Locale")])).toBe(
			"fr",
		);
		expect(resolve(request({ cookies: { lang: "xx" } }))).toBe("en");
	});
});

describe("fallbackChain and directionOf", () => {
	it("falls back from a region to its language, then the default", () => {
		expect(fallbackChain("zh-Hant-TW", "en")).toEqual(["zh-Hant-TW", "zh-Hant", "zh", "en"]);
		expect(fallbackChain("en", "en")).toEqual(["en"]);
	});

	it("writes Arabic and Hebrew right to left", () => {
		expect(directionOf("ar-EG")).toBe("rtl");
		expect(directionOf("he")).toBe("rtl");
		expect(directionOf("fr")).toBe("ltr");
	});
});

describe("Lang.remember", () => {
	it("keeps a Locale in the cookie Locale.cookie reads, on any response", () => {
		const response = Lang.remember(redirect("/settings"), "fr" as never);
		const header = HttpServerResponse.toWeb(response).headers.get("set-cookie");
		expect(header).toMatch(/^lang=fr; Max-Age=31536000; Path=\/; SameSite=Lax/);
		expect(response.headers.location).toBe("/settings");
	});
});
