import { Effect, Schema } from "effect";
import { Html, HtmlServer } from "effect/ui/html";
import { describe, expect, it } from "vitest";

import { contextMenu } from "../../src/kit/headless.ts";

const render = async (open: boolean) => {
	const Row = Html.component({ name: "Row", model: Schema.Null, message: Schema.Never }).make({
		init: () => null,
		update: {},
		view: (h) =>
			contextMenu(h, {
				open,
				area: "report.pdf",
				items: [
					{ value: "rename", label: "Rename" },
					{ value: "delete", label: "Delete", destructive: true, separated: true },
				],
				onOpenChange: () => undefined as never,
				onPick: () => undefined as never,
			}),
	});
	return (await Effect.runPromise(HtmlServer.renderToHtml(Row, {}))).html;
};

describe("Ui.contextMenu", () => {
	it("draws the area and the Kit's menu items", async () => {
		const html = await render(true);
		expect(html).toContain("report.pdf");
		expect(html).toMatch(/class="ui-menu"/);
		expect(html).toMatch(/role="menuitem"[^>]*>Rename</);
		expect(html).toMatch(/class="ui-menu-separator"/);
		expect(html).toMatch(/data-variant="destructive"/);
	});
});
