import { DateTime, Effect, Schema } from "effect";
import { Html, HtmlServer } from "effect/ui/html";
import { describe, expect, it } from "vitest";

import { dateRangePicker, rangeCalendar } from "../../src/kit/headless.ts";

const day = (iso: string) => DateTime.makeUnsafe(`${iso}T00:00:00Z`);
const range = { start: day("2026-12-20"), end: day("2026-12-27") };
const shown = { month: day("2026-12-01"), today: day("2026-12-05"), locale: "en-US" };
const none = () => undefined as never;
const Page = Html.component({ name: "Page", model: Schema.Null, message: Schema.Never });

describe("Ui.rangeCalendar", () => {
	it("marks the range's days and shows the months asked for", async () => {
		const page = Page.make({
			init: () => null,
			update: {},
			view: (h) =>
				rangeCalendar(h, { ...shown, value: range, months: 2, onPick: none, onMonth: none }),
		});
		const markup = (await Effect.runPromise(HtmlServer.renderToHtml(page, {}))).html;
		expect(markup).toMatch(/class="ui-calendar ui-range-calendar"/);
		expect(markup.match(/class="ui-calendar-month"/g)).toHaveLength(2);
		expect(markup).toMatch(/data-range-start[^>]*>20</);
		expect(markup).toMatch(/data-range-end[^>]*>27</);
	});
});

describe("Ui.dateRangePicker", () => {
	it("draws a button with the range, and its ends in fields", async () => {
		const page = Page.make({
			init: () => null,
			update: {},
			view: (h) =>
				dateRangePicker(h, {
					...shown,
					open: false,
					label: "Stay",
					value: range,
					startName: "from",
					endName: "to",
					onPick: none,
					onMonth: none,
					onOpenChange: none,
				}),
		});
		const markup = (await Effect.runPromise(HtmlServer.renderToHtml(page, {}))).html;
		expect(markup).toMatch(/class="ui-date-range-picker-value"[^>]*>Dec 20\s–\s27, 2026</);
		expect(markup).toContain('<input type="hidden" name="from" value="2026-12-20">');
		expect(markup).toContain('<input type="hidden" name="to" value="2026-12-27">');
	});
});
