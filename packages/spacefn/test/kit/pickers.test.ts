import { describe, expect, it } from "vitest";

import {
	calendar,
	combobox,
	datePicker,
	dateRangePicker,
	rangeCalendar,
	timePicker,
} from "../../src/kit/html.ts";

describe("the Datastar pickers", () => {
	it("draw a calendar whose days the browser fills, with its value in a field", () => {
		const markup = calendar({ name: "day", value: "2026-12-05", min: "2026-01-01" }).toString();
		expect(markup).toMatch(/<ui-calendar class="ui-calendar"[^>]*data-value="2026-12-05"/);
		expect(markup).toContain('data-min="2026-01-01"');
		expect(markup).toMatch(/class="ui-calendar-months" data-ignore-morph/);
		expect(markup).toContain('<input type="hidden" name="day" value="2026-12-05">');
	});

	it("draw a date picker whose button opens its calendar", () => {
		const markup = datePicker({ id: "ship", name: "ship", value: "2026-12-24" }).toString();
		expect(markup).toMatch(
			/<input class="ui-input-group-control"[^>]*name="ship" value="2026-12-24"/,
		);
		expect(markup).toContain('popovertarget="ship-calendar"');
		expect(markup).toMatch(/id="ship-calendar" popover="auto"/);
		expect(markup).toContain('data-value="2026-12-24"');
	});

	it("draw a range calendar whose two ends go in their own fields", () => {
		const markup = rangeCalendar({
			startName: "from",
			endName: "to",
			start: "2026-12-20",
			end: "2026-12-27",
			months: 2,
		}).toString();
		expect(markup).toMatch(/<ui-calendar class="ui-calendar ui-range-calendar"[^>]*data-range/);
		expect(markup).toContain('data-start="2026-12-20" data-end="2026-12-27" data-months="2"');
		expect(markup).toContain(
			'<input type="hidden" name="from" value="2026-12-20" data-end="start">',
		);
		expect(markup).toContain('<input type="hidden" name="to" value="2026-12-27" data-end="end">');
	});

	it("draw a date range picker whose button shows the range and opens two months", () => {
		const markup = dateRangePicker({
			id: "stay",
			startName: "from",
			endName: "to",
			start: "2026-12-20",
			end: "2026-12-27",
		}).toString();
		expect(markup).toContain('popovertarget="stay-calendar"');
		expect(markup).toMatch(/class="ui-date-range-picker-value"[^>]*>2026-12-20 – 2026-12-27</);
		expect(markup).toMatch(/id="stay-calendar" popover="auto"/);
		expect(markup).toContain('data-months="2"');
	});

	it("draw an empty date range picker with its placeholder", () => {
		const markup = dateRangePicker({ id: "stay", placeholder: "Any dates" }).toString();
		expect(markup).toMatch(/data-empty[^>]*>Any dates</);
	});

	it("draw a time picker as a box per part, with a list of times", () => {
		const markup = timePicker({ id: "at", name: "at", value: "09:30", stepMinutes: 15 }).toString();
		expect(markup).toContain(
			'<input class="ui-date-field-value" type="hidden" name="at" value="09:30">',
		);
		expect(markup).toMatch(/data-segment="hour" data-value="9"[^>]*>09</);
		expect(markup).toMatch(/data-segment="dayPeriod" data-value="0"[^>]*>AM</);
		expect(markup).toContain('data-step="15"');
		expect(markup).toContain('popovertarget="at-times"');
		expect(markup).toContain('data-value="09:30" aria-selected="true">9:30 AM<');
		expect(markup.match(/class="ui-time-option"/g)).toHaveLength(96);
		expect(markup).not.toContain('type="time"');
	});

	it("draw a 24-hour time picker with seconds, listing times between min and max", () => {
		const markup = timePicker({
			name: "at",
			seconds: true,
			hour12: false,
			min: "09:00",
			max: "11:00",
		}).toString();
		expect(markup).toMatch(/data-segment="hour"[^>]*aria-valuemin="0" aria-valuemax="23"/);
		expect(markup).toContain('data-segment="second"');
		expect(markup).not.toContain("dayPeriod");
		expect(markup.match(/class="ui-time-option"/g)).toHaveLength(5);
	});

	it("draw a combobox showing the picked item's label", () => {
		const markup = combobox({
			id: "c",
			name: "country",
			value: "mm",
			items: [
				{ value: "fr", label: "France" },
				{ value: "mm", label: "Myanmar" },
			],
		}).toString();
		expect(markup).toMatch(/role="combobox"[^>]*aria-controls="c-list"/);
		expect(markup).toMatch(/value="Myanmar"[^>]*role="combobox"/);
		expect(markup).toContain('<input type="hidden" name="country" value="mm">');
		expect(markup).toMatch(/id="c-option-1" role="option" data-value="mm" aria-selected="true"/);
		expect(markup).toMatch(/data-value="fr" aria-selected="false"/);
	});
});
