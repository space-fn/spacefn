import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { addLocale } from "../../src/infra/commands/lang.ts";
import { KIT_MESSAGES } from "../../src/kit/lang.ts";

const langDir = () => {
	const dir = mkdtempSync(join(tmpdir(), "lang-add-"));
	mkdirSync(join(dir, "en"));
	writeFileSync(join(dir, "en", "common.json"), '{ "title": "Shop" }');
	return dir;
};

describe("space locale:add", () => {
	it("copies the default Locale's files, and the Kit's words to translate", () => {
		const dir = langDir();
		expect(addLocale(dir, "en", "fr", KIT_MESSAGES)).toEqual(["common.json", "kit.json"]);
		const kit = JSON.parse(readFileSync(join(dir, "fr", "kit.json"), "utf8"));
		expect(kit.error.notFound.title).toBe("Page not found");
		expect(kit.dialog.close).toBe("Close");
		expect(addLocale(dir, "en", "fr", KIT_MESSAGES)).toEqual([]);
	});

	it("copies the default Locale's own kit.json when it has one", () => {
		const dir = langDir();
		writeFileSync(join(dir, "en", "kit.json"), '{ "dialog": { "close": "Done" } }');
		expect(addLocale(dir, "en", "fr", KIT_MESSAGES)).toEqual(["common.json", "kit.json"]);
		expect(readFileSync(join(dir, "fr", "kit.json"), "utf8")).toContain("Done");
	});
});
