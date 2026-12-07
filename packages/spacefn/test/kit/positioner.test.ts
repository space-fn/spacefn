import { readFile } from "node:fs/promises";

import { DateTime, Effect, Schema } from "effect";
import { Html, HtmlServer } from "effect/ui/html";
import { describe, expect, it } from "vitest";

import { datePicker } from "../../src/kit/headless.ts";

const Page = Html.component({ name: "Page", model: Schema.Null, message: Schema.Never });
const none = () => undefined as never;
const day = DateTime.makeUnsafe("2026-12-05T00:00:00Z");

describe("a headless popup", () => {
	it("shows a .ui-popover in its positioner where the positioner puts it", async () => {
		const page = Page.make({
			init: () => null,
			update: {},
			view: (h) =>
				datePicker(h, {
					value: null,
					open: true,
					month: day,
					today: day,
					label: "Due",
					onPick: none,
					onOpenChange: none,
					onMonth: none,
				}),
		});
		const markup = (await Effect.runPromise(HtmlServer.renderToHtml(page, {}))).html;
		// The positioner is the popover; the .ui-popover in it never matches :popover-open.
		expect(markup).toMatch(
			/<div class="ui-positioner"[^>]*popover="manual"[^>]*><div class="ui-popover ui-date-picker-popup"/,
		);
		const css = await readFile(
			new URL("../../src/kit/components/menu/menu.css", import.meta.url),
			"utf8",
		);
		const rule = /\.ui-positioner > \.ui-popover \{([^}]*)\}/.exec(css)?.[1] ?? "";
		expect(rule).toContain("position: static;");
		expect(rule).toContain("opacity: 1;");
	});
});
