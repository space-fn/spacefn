import { describe, expect, it } from "vitest";

import { calendar, combobox, datePicker } from "../../src/kit/html.ts";

describe("the Datastar pickers", () => {
	it("draw a calendar whose days the browser fills, with its value in a field", () => {
		const markup = calendar({ name: "day", value: "2026-12-05", min: "2026-01-01" }).toString();
		expect(markup).toMatch(/<ui-calendar class="ui-calendar"[^>]*data-value="2026-12-05"/);
		expect(markup).toContain('data-min="2026-01-01"');
		expect(markup).toMatch(/class="ui-calendar-month" data-ignore-morph/);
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
