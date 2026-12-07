import { readFile } from "node:fs/promises";

import { DateTime, Effect, Schema } from "effect";
import { Html, HtmlServer } from "effect/ui/html";
import { describe, expect, it } from "vitest";

import { datePicker } from "../../src/kit/headless.ts";

const Page = Html.component({ name: "Page", model: Schema.Null, message: Schema.Never });
const none = () => undefined as never;
const day = DateTime.makeUnsafe("2026-12-05T00:00:00Z");

describe("the input group", () => {
	it("sizes a headless part's input, though a display: contents span wraps it", async () => {
		const page = Page.make({
			init: () => null,
			update: {},
			view: (h) =>
				datePicker(h, {
					value: null,
					open: false,
					month: day,
					today: day,
					label: "Due",
					onPick: none,
					onOpenChange: none,
					onMonth: none,
				}),
		});
		const markup = (await Effect.runPromise(HtmlServer.renderToHtml(page, {}))).html;
		// The headless date picker's input isn't the group's child.
		expect(markup).toMatch(
			/class="ui-input-group"><span style="display:contents"><input class="ui-input-group-control"/,
		);
		const css = await readFile(
			new URL("../../src/kit/components/input-group/input-group.css", import.meta.url),
			"utf8",
		);
		// So the control's rule reaches any descendant, not only a child.
		expect(css).toMatch(/\t& \.ui-input-group-control \{/);
	});
});
