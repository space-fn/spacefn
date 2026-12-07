import { describe, expect, it } from "vitest";

import {
	compose,
	parse,
	pieces,
	usesHour12,
} from "../../src/kit/components/date-field/segments.ts";

const date = { date: true, time: false, seconds: false };
const time = { date: false, time: true, seconds: false };

describe("a date field's parts", () => {
	it("follow the locale's order and clock", () => {
		const parts = (locale: string, s = { ...date, time: true }) =>
			pieces(locale, s).flatMap((p) => ("part" in p ? [p.part] : []));
		expect(parts("en-US")).toEqual(["month", "day", "year", "hour", "minute", "dayPeriod"]);
		expect(parts("de-DE")).toEqual(["day", "month", "year", "hour", "minute"]);
		expect(parts("ja-JP", date)).toEqual(["year", "month", "day"]);
		expect(usesHour12("en-US", { ...time, hour12: false })).toBe(false);
	});

	it("read a value and write it back", () => {
		expect(parse("2026-12-24T13:05", { ...date, time: true }, true)).toEqual({
			year: 2026,
			month: 12,
			day: 24,
			hour: 1,
			dayPeriod: 1,
			minute: 5,
		});
		expect(compose({ hour: 12, dayPeriod: 0, minute: 30 }, time, true)).toBe("00:30");
		expect(compose({ hour: 9, minute: 7, second: 3 }, { ...time, seconds: true }, false)).toBe(
			"09:07:03",
		);
	});

	it("make no value while a part is missing, and keep a day within its month", () => {
		expect(compose({ year: 2026, month: 2 }, date, false)).toBe("");
		expect(compose({ year: 2028, month: 2, day: 31 }, date, false)).toBe("2028-02-29");
		expect(compose({ hour: 9, minute: 0 }, time, true)).toBe("");
	});
});
