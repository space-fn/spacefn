/** A part of a date or time typed in its own box. */
export type Part = "year" | "month" | "day" | "hour" | "minute" | "second" | "dayPeriod";
export type Piece = { readonly part: Part } | { readonly literal: string };
export type Fields = Partial<Record<Part, number>>;

/** Which parts a field takes. */
export interface Shape {
	readonly date: boolean;
	readonly time: boolean;
	readonly seconds: boolean;
	/** A 12-hour clock with AM and PM; the locale's choice when left out. */
	readonly hour12?: boolean | undefined;
}

const PARTS: ReadonlySet<string> = new Set([
	"year",
	"month",
	"day",
	"hour",
	"minute",
	"second",
	"dayPeriod",
]);
const SAMPLE = new Date(Date.UTC(2026, 11, 24, 13, 5, 9));

const formatter = (locale: string, s: Shape) =>
	new Intl.DateTimeFormat(locale, {
		timeZone: "UTC",
		...(s.date ? { year: "numeric", month: "2-digit", day: "2-digit" } : {}),
		...(s.time
			? {
					hour: "2-digit",
					minute: "2-digit",
					...(s.seconds ? { second: "2-digit" } : {}),
					...(s.hour12 === undefined ? {} : { hour12: s.hour12 }),
				}
			: {}),
	} as Intl.DateTimeFormatOptions);

/** The parts and what's written between them, in the locale's order. */
export const pieces = (locale: string, s: Shape): ReadonlyArray<Piece> =>
	formatter(locale, s)
		.formatToParts(SAMPLE)
		.map((p) => (PARTS.has(p.type) ? { part: p.type as Part } : { literal: p.value }));

/** The locale's words for before and after noon. */
export const periods = (locale: string): readonly [string, string] => {
	const f = new Intl.DateTimeFormat(locale, { hour: "numeric", hour12: true, timeZone: "UTC" });
	const at = (h: number) =>
		f.formatToParts(Date.UTC(2026, 0, 1, h)).find((p) => p.type === "dayPeriod")?.value;
	return [at(1) ?? "AM", at(13) ?? "PM"];
};

/** The lowest and highest number a part takes. */
export const range = (part: Part, hour12: boolean): readonly [number, number] => {
	switch (part) {
		case "year":
			return [1, 9999];
		case "month":
			return [1, 12];
		case "day":
			return [1, 31];
		case "hour":
			return hour12 ? [1, 12] : [0, 23];
		case "dayPeriod":
			return [0, 1];
		default:
			return [0, 59];
	}
};

export const PLACEHOLDER: Record<Part, string> = {
	year: "yyyy",
	month: "mm",
	day: "dd",
	hour: "hh",
	minute: "mm",
	second: "ss",
	dayPeriod: "AM",
};

/** A part's number as its box shows it. */
export const text = (part: Part, n: number, labels: readonly [string, string]) =>
	part === "dayPeriod" ? labels[n ? 1 : 0] : String(n).padStart(part === "year" ? 4 : 2, "0");

const pad = (n: number, width = 2) => String(n).padStart(width, "0");
const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** A value (`YYYY-MM-DD`, `HH:mm[:ss]` or both joined by `T`) as its parts. */
export const parse = (value: string | undefined, s: Shape, hour12: boolean): Fields => {
	if (!value) return {};
	const date = s.date ? /^(\d{4})-(\d{2})-(\d{2})/.exec(value) : null;
	const time = s.time ? /(?:^|T)(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value) : null;
	const fields: { -readonly [K in Part]?: number } = {};
	if (date) [fields.year, fields.month, fields.day] = [+date[1]!, +date[2]!, +date[3]!];
	if (time) {
		const hour = +time[1]!;
		fields.hour = hour12 ? hour % 12 || 12 : hour;
		if (hour12) fields.dayPeriod = hour >= 12 ? 1 : 0;
		fields.minute = +time[2]!;
		if (s.seconds) fields.second = +(time[3] ?? 0);
	}
	return fields;
};

/** The value its parts make, or `""` while one is missing. A day past its month's end is its last. */
export const compose = (f: Fields, s: Shape, hour12: boolean): string => {
	let out = "";
	if (s.date) {
		if (f.year === undefined || f.month === undefined || f.day === undefined) return "";
		out = `${pad(f.year, 4)}-${pad(f.month)}-${pad(Math.min(f.day, daysIn(f.year, f.month)))}`;
	}
	if (s.time) {
		if (f.hour === undefined || f.minute === undefined) return "";
		if (s.seconds && f.second === undefined) return "";
		if (hour12 && f.dayPeriod === undefined) return "";
		const hour = hour12 ? (f.hour % 12) + (f.dayPeriod ? 12 : 0) : f.hour;
		const time = `${pad(hour)}:${pad(f.minute)}${s.seconds ? `:${pad(f.second!)}` : ""}`;
		out = out ? `${out}T${time}` : time;
	}
	return out;
};

/** Whether the locale's clock, or the one asked for, runs to 12 with AM and PM. */
export const usesHour12 = (locale: string, s: Shape) =>
	s.time && pieces(locale, s).some((p) => "part" in p && p.part === "dayPeriod");
