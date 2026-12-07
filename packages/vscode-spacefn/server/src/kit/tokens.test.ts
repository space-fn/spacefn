import { describe, expect, test } from "vitest";
import { getCSSLanguageService } from "vscode-css-languageservice";

import { allTokens, tokenDoc, tokenItems, valueColors } from "./tokens";

const cssLS = getCSSLanguageService();

describe("tokens", () => {
	test("finds both colours of a light-dark pair", () => {
		expect(valueColors(cssLS, "light-dark(#ffffff, #000000)")).toEqual(["#ffffffff", "#000000ff"]);
		expect(valueColors(cssLS, "0.5rem")).toEqual([]);
	});

	test("documents a token with its source and a swatch per colour", () => {
		const doc = tokenDoc(cssLS, {
			name: "--bg",
			value: "light-dark(#fff, #000)",
			source: "app/theme.css",
		});
		expect(doc).toContain("**--bg** · app/theme.css");
		expect(doc.match(/!\[#[0-9a-f]+\]\(data:image\/svg\+xml;base64,/g)).toHaveLength(2);
		expect(doc).toContain("light `#ffffffff`");
		expect(doc).toContain("dark `#000000ff`");
	});

	test("offers Kit and theme tokens before other custom properties", () => {
		const kit = {
			classes: new Map(),
			tokens: new Map([["--bg", { name: "--bg", value: "red", source: "Kit" }]]),
		};
		const tokens = allTokens(
			kit,
			new Map([
				["--bg", "blue"],
				["--gap", "1rem"],
			]),
		);
		expect(tokens.get("--bg")?.value).toBe("red");
		const items = tokenItems(cssLS, tokens, "--", (name) => ({
			range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
			newText: name,
		}));
		expect(items.map((i) => [i.label, i.kind])).toEqual([
			["--bg", 16],
			["--gap", 10],
		]);
	});
});
