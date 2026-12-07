import { describe, expect, it } from "vitest";

import { registryUrl, themeCss } from "../../src/infra/make/theme.ts";

describe("space make:theme", () => {
	it("finds a tweakcn link's registry item", () => {
		expect(registryUrl("https://tweakcn.com/themes/cm9abc")).toBe(
			"https://tweakcn.com/r/themes/cm9abc",
		);
		expect(registryUrl("https://tweakcn.com/editor/theme?theme=modern-minimal")).toBe(
			"https://tweakcn.com/r/themes/modern-minimal.json",
		);
		expect(registryUrl("https://example.com/r/brand.json")).toBe(
			"https://example.com/r/brand.json",
		);
	});

	it("pairs each colour with light-dark() and keeps the rest from light", () => {
		const css = themeCss(
			{
				name: "brand",
				cssVars: {
					theme: { "font-sans": "Inter, sans-serif", radius: "0.375rem" },
					light: {
						background: "oklch(1 0 0)",
						primary: "oklch(0.6 0.2 260)",
						"letter-spacing": "0em",
						"shadow-sm": "0 1px 2px #0001",
					},
					dark: {
						background: "oklch(0.2 0 0)",
						primary: "oklch(0.6 0.2 260)",
						"letter-spacing": "0.01em",
						"shadow-sm": "0 1px 2px #0003",
					},
				},
			},
			"https://tweakcn.com/themes/brand",
		);
		expect(css).toContain('The App\'s Theme, "brand", from https://tweakcn.com/themes/brand');
		expect(css).toContain("\t--background: light-dark(oklch(1 0 0), oklch(0.2 0 0));");
		expect(css).toContain("\t--primary: oklch(0.6 0.2 260);");
		expect(css).toContain("\t--font-sans: Inter, sans-serif;");
		expect(css).toContain("\t--radius: 0.375rem;");
		expect(css).toContain("\t--tracking-normal: 0em;");
		expect(css).toContain("\t--shadow-sm: 0 1px 2px #0001;");
		expect(css).not.toContain(".dark");
	});
});
