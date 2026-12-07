import { describe, expect, it } from "vitest";

import { caption, clampMonth, parseTyped } from "../../src/kit/components/calendar/dates.ts";

describe("a date typed in a date picker", () => {
	const read = (text: string, locale = "en-US") => parseTyped(text, locale, 2026, 12);

	it("reads ISO, names and the locale's numeric order", () => {
		expect(read("2026-12-24")).toEqual({ year: 2026, month: 12, day: 24 });
		expect(read("24 Dec 2026")).toEqual({ year: 2026, month: 12, day: 24 });
		expect(read("December 24th, 2027")).toEqual({ year: 2027, month: 12, day: 24 });
		expect(read("12/24/2026")).toEqual({ year: 2026, month: 12, day: 24 });
		expect(read("24/12/2026", "en-GB")).toEqual({ year: 2026, month: 12, day: 24 });
		expect(read("12/25/27")).toEqual({ year: 2027, month: 12, day: 25 });
		expect(read("24. Dezember 2026", "de-DE")).toEqual({ year: 2026, month: 12, day: 24 });
	});

	it("reads a month alone as one to show", () => {
		expect(read("march 2030")).toEqual({ year: 2030, month: 3 });
		expect(read("sep")).toEqual({ year: 2026, month: 9 });
		expect(read("2028")).toEqual({ year: 2028, month: 12 });
	});

	it("reads nothing from what names no real date", () => {
		expect(read("")).toBeUndefined();
		expect(read("24")).toBeUndefined();
		expect(read("hello")).toBeUndefined();
		expect(read("2026-02-30")).toBeUndefined();
		expect(read("13/01/2026")).toBeUndefined();
	});
});

describe("a calendar's month and year lists", () => {
	it("offer the locale's months, those out of bounds disabled, and years around this one", () => {
		const { months, years } = caption({ year: 2026, month: 6 }, 2026, "en-US", {
			year: 2026,
			month: 3,
		});
		expect(months.map((m) => m.label).slice(0, 3)).toEqual(["Jan", "Feb", "Mar"]);
		expect(months.filter((m) => m.disabled).map((m) => m.value)).toEqual([1, 2]);
		expect(years[0]).toBe(2026);
		expect(years.at(-1)).toBe(2076);
		expect(caption({ year: 1900, month: 1 }, 2026, "en-US").years[0]).toBe(1900);
	});

	it("keep a picked month within bounds", () => {
		const min = { year: 2026, month: 3 };
		const max = { year: 2027, month: 2 };
		expect(clampMonth({ year: 2025, month: 12 }, min, max)).toEqual(min);
		expect(clampMonth({ year: 2030, month: 1 }, min, max)).toEqual(max);
		expect(clampMonth({ year: 2026, month: 8 }, min, max)).toEqual({ year: 2026, month: 8 });
	});
});
