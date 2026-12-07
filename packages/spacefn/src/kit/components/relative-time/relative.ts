const UNITS: ReadonlyArray<readonly [Intl.RelativeTimeFormatUnit, number]> = [
	["year", 365 * 24 * 3600],
	["month", 30 * 24 * 3600],
	["week", 7 * 24 * 3600],
	["day", 24 * 3600],
	["hour", 3600],
	["minute", 60],
];

/** How long ago, or how far off, `at` is from `now`, in the largest whole unit: `3 hours ago`, `in 2 days`. */
export const relativeLabel = (at: number, now: number, locale = "en-US"): string => {
	const seconds = Math.round((at - now) / 1000);
	const format = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
	for (const [unit, size] of UNITS)
		if (Math.abs(seconds) >= size) return format.format(Math.trunc(seconds / size), unit);
	return format.format(0, "second");
};

/** The full date and time, for the tooltip. */
export const fullLabel = (at: number, locale = "en-US"): string =>
	new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(at);
