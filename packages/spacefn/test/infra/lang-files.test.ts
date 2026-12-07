import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { langEdit, langGaps, setTranslation } from "../../src/infra/lang-files.ts";
import { i18nPage } from "../../src/kit/showcase/i18n.ts";

const langDir = (files: Record<string, unknown>) => {
	const dir = mkdtempSync(join(tmpdir(), "lang-files-"));
	for (const [path, json] of Object.entries(files)) {
		mkdirSync(join(dir, path, ".."), { recursive: true });
		writeFileSync(join(dir, path), JSON.stringify(json));
	}
	return dir;
};

const kit = { "dialog.close": "Close" };

describe("the /__space/i18n page", () => {
	it("lists the keys each Locale lacks, and the Kit's where it translates them", () => {
		const dir = langDir({
			"en/common.json": { title: "Shop", cart: { empty: "Nothing here" } },
			"fr/common.json": { title: "Boutique" },
			"fr/kit.json": {},
			"de/common.json": { title: "Laden", cart: { empty: "Leer" } },
		});
		const found = langGaps(dir, "en", kit);
		expect(found?.locales).toEqual(["de", "fr"]);
		expect(found?.gaps).toEqual([
			{ locale: "fr", namespace: "common", key: "cart.empty", source: "Nothing here" },
			{ locale: "fr", namespace: "kit", key: "dialog.close", source: "Close" },
		]);
		const page = i18nPage(
			{ css: [], client: "/c.js" },
			{ dir: "app/lang", defaultLocale: "en", ...found! },
		).toString();
		expect(page).toContain('data-key="cart.empty"');
		expect(page).toContain("2 missing");
		expect(page).toContain("Complete");
		expect(langGaps(join(dir, "none"), "en", kit)).toBeUndefined();
	});

	it("writes a Translation into the Lang file, nesting its key", async () => {
		const dir = langDir({ "fr/common.json": { title: "Boutique", "a.b": "flat" } });
		const save = (key: string, text: string) =>
			setTranslation(dir, langEdit({ locale: "fr", namespace: "common", key, text })!);
		expect(await save("cart.empty", "Rien ici")).toBe(true);
		expect(await save("a.b", "plat")).toBe(true);
		expect(await save("title.x", "no")).toBe(false);
		expect(await save("cart", "no")).toBe(false);
		expect(JSON.parse(readFileSync(join(dir, "fr", "common.json"), "utf8"))).toEqual({
			title: "Boutique",
			"a.b": "plat",
			cart: { empty: "Rien ici" },
		});
		expect(
			await setTranslation(
				dir,
				langEdit({ locale: "de", namespace: "kit", key: "dialog.close", text: "Schließen" })!,
			),
		).toBe(true);
		expect(readFileSync(join(dir, "de", "kit.json"), "utf8")).toContain("Schließen");
	});

	it("takes only a Locale, Namespace, key and text that can't leave the Lang folder", () => {
		const good = { locale: "fr", namespace: "common", key: "cart.empty", text: "x" };
		expect(langEdit(good)).toEqual(good);
		for (const bad of [
			{ ...good, locale: "../etc" },
			{ ...good, namespace: "../../x" },
			{ ...good, key: "__proto__.polluted" },
			{ ...good, key: "a..b" },
			{ ...good, text: "" },
			{ ...good, text: 1 },
			null,
		])
			expect(langEdit(bad)).toBeUndefined();
	});
});
