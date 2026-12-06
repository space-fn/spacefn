import { describe, expect, it } from "vitest";

import { isScriptUrl } from "../../src/kit/core/node.ts";
import { breadcrumb, buttonLink } from "../../src/kit/html.ts";

describe("a URL the Kit writes", () => {
	it("tells a script URL as a browser reads it", () => {
		for (const url of [
			"javascript:alert(1)",
			" JaVaScRiPt:x",
			"java\nscript:x",
			"\u0001vbscript:x",
		])
			expect(isScriptUrl(url)).toBe(true);
		for (const url of ["/orders", "https://example.com/javascript:", "mailto:a@b.co", "#top", ""])
			expect(isScriptUrl(url)).toBe(false);
	});

	it("writes # for a link that would run script", () => {
		expect(buttonLink({ href: "javascript:alert(1)" }).toString()).toContain('href="#"');
		expect(buttonLink({ href: "/orders" }).toString()).toContain('href="/orders"');
		const crumbs = breadcrumb({
			items: [{ label: "Site", href: "JAVASCRIPT:x" }, { label: "Here" }],
		});
		expect(crumbs.toString()).not.toMatch(/javascript:/i);
	});
});
