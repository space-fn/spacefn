import { memoryServices, testApp } from "spacefn/testing";
import { describe, expect, it } from "vitest";

import { manifest } from "#space/manifest.ts";

describe("the release notes", () => {
	it("lists each release, newest first", async () => {
		await using app = testApp(manifest, memoryServices);
		const page = await (await app.fetch("/")).text();
		expect(page.indexOf("1.1.0")).toBeLessThan(page.indexOf("1.0.0"));
		expect(page).toContain('<time datetime="2026-10-01">');
		expect(page).toContain("Release notes</title>");
	});
});
