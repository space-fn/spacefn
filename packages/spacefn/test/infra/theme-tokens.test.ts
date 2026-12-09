import { describe, expect, it } from "@effect/vitest";

import { setTokens, themeTokens } from "../../src/infra/theme-tokens.ts";

describe("setTokens", () => {
	it("replaces a token's value and keeps the rest", () => {
		const css = `@import "x.css";\n\n:root {\n\t--radius: 0.5rem;\n\t--primary: red;\n}\n`;
		expect(setTokens(css, { primary: "light-dark(blue, navy)" })).toBe(
			`@import "x.css";\n\n:root {\n\t--radius: 0.5rem;\n\t--primary: light-dark(blue, navy);\n}\n`,
		);
	});

	it("leaves commented hints alone", () => {
		const css = `/* --primary: oklch(0.5 0.2 262); */\n:root {\n\t/* --primary: x; */\n\t--radius: 0.5rem;\n}\n`;
		expect(setTokens(css, { primary: "blue" })).toBe(
			`/* --primary: oklch(0.5 0.2 262); */\n:root {\n\t/* --primary: x; */\n\t--radius: 0.5rem;\n\t--primary: blue;\n}\n`,
		);
	});

	it("adds a missing token after replacing others", () => {
		const css = `:root {\n\t--radius: 0.5rem\n}\n.x { color: red; }\n`;
		expect(setTokens(css, { radius: "1rem", "font-sans": "Inter, sans-serif" })).toBe(
			`:root {\n\t--radius: 1rem;\n\t--font-sans: Inter, sans-serif;\n}\n.x { color: red; }\n`,
		);
	});

	it("replaces a value that spans lines", () => {
		const css = `:root {\n\t--font-sans:\n\t\tGeist,\n\t\tsans-serif;\n\t--radius: 0;\n}\n`;
		expect(setTokens(css, { "font-sans": "Inter" })).toBe(
			`:root {\n\t--font-sans: Inter;\n\t--radius: 0;\n}\n`,
		);
	});

	it("does not mistake a longer name for the token", () => {
		const css = `:root {\n\t--primary-foreground: white;\n}\n`;
		expect(setTokens(css, { primary: "blue" })).toBe(
			`:root {\n\t--primary-foreground: white;\n\t--primary: blue;\n}\n`,
		);
	});

	it("makes a :root block when there is none", () => {
		expect(setTokens("", { radius: "1rem" })).toBe(":root {\n\t--radius: 1rem;\n}\n");
		expect(setTokens(`@import "x.css";\n`, { radius: "1rem" })).toBe(
			`@import "x.css";\n\n:root {\n\t--radius: 1rem;\n}\n`,
		);
	});

	it("works in a layered :root", () => {
		const css = `@layer ui.theme {\n\t:root {\n\t\t--radius: 0;\n\t}\n}\n`;
		expect(setTokens(css, { radius: "1rem" })).toBe(
			`@layer ui.theme {\n\t:root {\n\t\t--radius: 1rem;\n\t}\n}\n`,
		);
	});
});

describe("themeTokens", () => {
	it("takes the Theme's tokens with plain values", () => {
		expect(themeTokens({ tokens: { primary: "oklch(0.5 0.2 262)", radius: "1rem" } })).toEqual({
			primary: "oklch(0.5 0.2 262)",
			radius: "1rem",
		});
	});

	it("takes the Docs site tokens", () => {
		const tokens = { "docs-accent": "light-dark(oklch(0.4 0 0), color(srgb 0.9 0.9 0.9))" };
		expect(themeTokens({ tokens })).toEqual(tokens);
	});

	it.each([
		["no tokens", {}],
		["an empty set", { tokens: {} }],
		["a list", { tokens: ["primary"] }],
		["an unknown name", { tokens: { "--primary": "red" } }],
		["another property", { tokens: { color: "red" } }],
		["a number", { tokens: { radius: 1 } }],
		["an empty value", { tokens: { radius: " " } }],
		["a semicolon", { tokens: { radius: "1rem; color: red" } }],
		["a brace", { tokens: { radius: "1rem } body {" } }],
		["a comment", { tokens: { radius: "1rem /*" } }],
		["a url", { tokens: { primary: "URL(x)" } }],
		["an at-rule", { tokens: { primary: "@import" } }],
		["a newline", { tokens: { primary: "red\n" } }],
		["a long value", { tokens: { primary: "a".repeat(301) } }],
	])("refuses %s", (_, body) => {
		expect(themeTokens(body)).toBeUndefined();
	});
});
