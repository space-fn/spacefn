/**
 * What the calendar's month and year lists offer, and how a date picker reads
 * a date typed loosely, shared by the Page and Datastar renderers.
 */

/** A calendar month: its year, and its month from 1 to 12. */
export interface YearMonth {
	readonly year: number;
	readonly month: number;
}

export interface Caption {
	readonly months: ReadonlyArray<{
		readonly value: number;
		readonly label: string;
		readonly disabled: boolean;
	}>;
	readonly years: ReadonlyArray<number>;
}

/** Years the list offers around this year, when no `min` or `max` bounds it. */
const yearsBefore = 100;
const yearsAfter = 50;

const order = (a: YearMonth) => a.year * 12 + a.month;

/** The months of `shown.year`, those outside `min`–`max` disabled, and the years to pick from. */
export const caption = (
	shown: YearMonth,
	thisYear: number,
	locale: string | undefined,
	min?: YearMonth,
	max?: YearMonth,
): Caption => {
	const name = new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" });
	const months = Array.from({ length: 12 }, (_, i) => {
		const month = { year: shown.year, month: i + 1 };
		return {
			value: i + 1,
			label: name.format(Date.UTC(2000, i, 1)),
			disabled:
				(min !== undefined && order(month) < order(min)) ||
				(max !== undefined && order(month) > order(max)),
		};
	});
	const first = Math.min(min?.year ?? thisYear - yearsBefore, shown.year);
	const last = Math.max(max?.year ?? thisYear + yearsAfter, shown.year);
	return { months, years: Array.from({ length: last - first + 1 }, (_, i) => first + i) };
};

/** `month` moved into `min`–`max`. */
export const clampMonth = (month: YearMonth, min?: YearMonth, max?: YearMonth): YearMonth =>
	min && order(month) < order(min) ? min : max && order(month) > order(max) ? max : month;

/** What was typed: a day, or only a month to show. */
export interface Typed extends YearMonth {
	readonly day?: number;
}

const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** The order the locale writes a date's numbers in, like `["month", "day", "year"]`. */
const numericOrder = (locale: string | undefined) =>
	new Intl.DateTimeFormat(locale, { timeZone: "UTC" })
		.formatToParts(Date.UTC(2000, 11, 31))
		.map((part) => part.type)
		.filter((type) => type === "day" || type === "month" || type === "year");

/** The month a word names, in the locale or in English: "dec", "Dezember", "September". */
const monthNamed = (word: string, locale: string | undefined): number | undefined => {
	if (word.length < 3) return undefined;
	for (const lang of [locale, "en"])
		for (const style of ["long", "short"] as const) {
			const name = new Intl.DateTimeFormat(lang, { month: style, timeZone: "UTC" });
			for (let i = 0; i < 12; i++) {
				const label = name
					.format(Date.UTC(2000, i, 1))
					.toLowerCase()
					.replace(".", "");
				if (label.startsWith(word)) return i + 1;
			}
		}
	return undefined;
};

/**
 * Reads a date typed the way people write one: `2026-12-24`, `24 Dec 2026`,
 * `December 24`, `12/24/2026` in the locale's order, or just `Dec 2026` or
 * `2026` for a month to show. A missing year is `thisYear`; a missing month,
 * `shownMonth`. Undefined when it names no real date or month.
 */
export const parseTyped = (
	text: string,
	locale: string | undefined,
	thisYear: number,
	shownMonth = 1,
): Typed | undefined => {
	const words = text.toLowerCase().match(/\p{L}+|\d+/gu) ?? [];
	if (words.length === 0) return undefined;
	let month: number | undefined;
	let year: number | undefined;
	const numbers: string[] = [];
	for (const word of words) {
		if (/^\d+$/.test(word)) numbers.push(word);
		else {
			const named = monthNamed(word, locale);
			// Short words, like the "th" of "24th", say nothing.
			if (named === undefined && word.length < 3) continue;
			if (named === undefined || month !== undefined) return undefined;
			month = named;
		}
	}
	// ISO, and any four-digit number, puts the year first or wherever it stands.
	const yearAt = numbers.findIndex((n) => n.length === 4);
	if (yearAt >= 0) year = Number(numbers.splice(yearAt, 1)[0]);
	let day: number | undefined;
	if (month !== undefined) {
		if (numbers.length > 1) return undefined;
		if (numbers[0] !== undefined) day = Number(numbers[0]);
	} else if (/^\d{4}-\d{1,2}(-\d{1,2})?$/.test(text.trim())) {
		[month, day] = numbers.map(Number);
	} else {
		const slots = numericOrder(locale).filter((slot) => year === undefined || slot !== "year");
		if (numbers.length === 1 && year === undefined) return undefined;
		if (numbers.length > slots.length) return undefined;
		const named = new Map(numbers.map((n, i) => [slots[i], Number(n)] as const));
		month = named.get("month");
		day = named.get("day");
		if (named.has("year")) {
			const short = named.get("year")!;
			year = short < 100 ? 2000 + short : short;
		}
	}
	year ??= thisYear;
	month ??= day === undefined ? shownMonth : undefined;
	if (month === undefined || month < 1 || month > 12 || year < 1) return undefined;
	if (day === undefined) return { year, month };
	if (day < 1 || day > daysIn(year, month)) return undefined;
	return { year, month, day };
};
