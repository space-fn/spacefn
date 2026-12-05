import { describe, expect, it } from "vitest";

import { select, textarea } from "../../src/kit/html.ts";

describe("the fields", () => {
	it("let a select's search field be forced on or off", () => {
		const options = [{ value: "a", label: "A" }];
		expect(select({ options }).toString()).not.toContain("data-searchable");
		expect(select({ options, searchable: true }).toString()).toContain('data-searchable="true"');
		expect(select({ options, searchable: false }).toString()).toContain('data-searchable="false"');
	});

	it("give an autoGrow textarea its least and most rows", () => {
		const markup = textarea({ rows: 2, autoGrow: true, maxRows: 6 }).toString();
		expect(markup).toContain("data-auto-grow");
		expect(markup).toContain('style="--ui-rows: 2; --ui-max-rows: 6"');
		expect(textarea({ rows: 3 }).toString()).not.toMatch(/data-auto-grow|style=/);
	});
});
