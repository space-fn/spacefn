import { describe, expect, it } from "vitest";

import { overlaySections } from "../../src/kit/showcase/overlays.ts";

const menubar = () => {
	const menus = overlaySections.find((section) => section.id === "menus");
	const specimen = menus?.specimens.find((s) => s.name === "Menubar");
	return String(specimen?.body ?? "");
};

/** The bar's own buttons, not the items in its menus. */
const triggers = (page: string) =>
	[...page.matchAll(/<button\b[^>]*>/g)]
		.map((m) => m[0])
		.filter((button) => !button.includes("ui-menu-item"));

/** What a click on `trigger` opens, as the browser does for `popovertarget`. */
const opens = (page: string, trigger: string) => {
	const id = /popovertarget="([^"]+)"/.exec(trigger)?.[1];
	if (id === undefined) return undefined;
	return new RegExp(`<div[^>]*\\bid="${id}"[^>]*>`).exec(page)?.[0];
};

describe("Ui.menubar in the showcase", () => {
	it("opens each trigger's menu on click", () => {
		const page = menubar();
		const all = triggers(page);
		expect(all.length).toBeGreaterThan(0);
		for (const trigger of all) {
			const menu = opens(page, trigger);
			expect(menu, trigger).toMatch(/\bpopover="auto"/);
			expect(menu, trigger).toMatch(/role="menu"/);
		}
	});
});
