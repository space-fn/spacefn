import { describe, expect, it } from "vitest";

import { themeHead } from "../../src/kit/html.ts";

describe("themeHead", () => {
	it("writes the response's nonce on its script, escaped", () => {
		expect(themeHead().value).toMatch(/^<script >\s/);
		expect(themeHead({ nonce: "r4nd0m+/=" }).value).toMatch(/^<script nonce="r4nd0m\+\/=">\s/);
		expect(themeHead({ nonce: '"><script>' }).value).toContain('nonce="&quot;&gt;&lt;script&gt;"');
	});
});
