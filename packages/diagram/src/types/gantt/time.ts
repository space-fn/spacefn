/** Dates and times for gantt charts, in UTC milliseconds so a chart draws the same everywhere. */

export const TickUnits = [
	"millisecond",
	"second",
	"minute",
	"hour",
	"day",
	"week",
	"month",
] as const;
export type TickUnit = (typeof TickUnits)[number];

const MS: Record<Exclude<TickUnit, "month">, number> = {
	millisecond: 1,
	second: 1000,
	minute: 60_000,
	hour: 3_600_000,
	day: 86_400_000,
	week: 604_800_000,
};

const DURATION_MS: Record<string, number> = {
	ms: 1,
	s: MS.second,
	m: MS.minute,
	h: MS.hour,
	d: MS.day,
	w: MS.week,
};

/** A duration such as `3d` or `1.5h`, in ms, or undefined when the text isn't one. */
export const duration = (text: string) => {
	const m = /^(\d+(?:\.\d+)?)(ms|s|m|h|d|w)$/.exec(text);
	return m ? Number(m[1]) * DURATION_MS[m[2]!]! : undefined;
};

const TOKENS = ["YYYY", "MM", "DD", "HH", "mm", "ss"] as const;
type Token = (typeof TOKENS)[number];

/**
 * A parser for a `dateFormat` made of YYYY, MM, DD, HH, mm and ss with literal separators,
 * or undefined when the format uses other tokens.
 */
export const dateParser = (format: string) => {
	const order: Token[] = [];
	let pattern = "";
	for (let i = 0; i < format.length;) {
		const token = TOKENS.find((t) => format.startsWith(t, i));
		if (token) {
			order.push(token);
			pattern += token === "YYYY" ? "(\\d{4})" : "(\\d{1,2})";
			i += token.length;
		} else if (/[A-Za-z]/.test(format[i]!)) return undefined;
		else {
			pattern += format[i]!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
			i++;
		}
	}
	const re = new RegExp(`^${pattern}$`);
	return (text: string) => {
		const m = re.exec(text);
		if (!m) return undefined;
		const part = (t: Token, fallback: number) => {
			const i = order.indexOf(t);
			return i < 0 ? fallback : Number(m[i + 1]);
		};
		return Date.UTC(
			part("YYYY", 1970),
			part("MM", 1) - 1,
			part("DD", 1),
			part("HH", 0),
			part("mm", 0),
			part("ss", 0),
		);
	};
};

const MONTHS = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const pad = (n: number) => String(n).padStart(2, "0");

/** Formats a time with the strftime subset %Y %y %m %d %e %b %B %a %A %H %M %S %%. */
export const format = (pattern: string, ms: number) => {
	const d = new Date(ms);
	return pattern.replace(/%([YymdebBaAHMS%])/g, (_, c: string) => {
		switch (c) {
			case "Y":
				return String(d.getUTCFullYear());
			case "y":
				return pad(d.getUTCFullYear() % 100);
			case "m":
				return pad(d.getUTCMonth() + 1);
			case "d":
				return pad(d.getUTCDate());
			case "e":
				return String(d.getUTCDate());
			case "b":
				return MONTHS[d.getUTCMonth()]!.slice(0, 3);
			case "B":
				return MONTHS[d.getUTCMonth()]!;
			case "a":
				return DAYS[d.getUTCDay()]!.slice(0, 3);
			case "A":
				return DAYS[d.getUTCDay()]!;
			case "H":
				return pad(d.getUTCHours());
			case "M":
				return pad(d.getUTCMinutes());
			case "S":
				return pad(d.getUTCSeconds());
			default:
				return "%";
		}
	});
};

export interface Interval {
	readonly count: number;
	readonly unit: TickUnit;
}

/** Steps a time by whole intervals; months step on the calendar. */
const step = (ms: number, { count, unit }: Interval) => {
	if (unit !== "month") return ms + count * MS[unit];
	const d = new Date(ms);
	return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + count, d.getUTCDate(), d.getUTCHours());
};

/** Rounds a time down to the start of its unit (a week starts on its day). */
const floor = (ms: number, unit: TickUnit) => {
	if (unit === "month") {
		const d = new Date(ms);
		return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
	}
	const size = unit === "week" ? MS.day : MS[unit];
	return Math.floor(ms / size) * size;
};

/** Tick times from the start of `from`'s unit up to `to`. */
export const ticks = (from: number, to: number, interval: Interval) => {
	const out: number[] = [];
	for (let t = floor(from, interval.unit); t <= to && out.length < 1000; t = step(t, interval))
		out.push(t);
	return out;
};

const AUTO: ReadonlyArray<Interval> = [
	...[1, 5, 10, 50, 100, 500].map((count) => ({ count, unit: "millisecond" as const })),
	...[1, 5, 15, 30].map((count) => ({ count, unit: "second" as const })),
	...[1, 5, 15, 30].map((count) => ({ count, unit: "minute" as const })),
	...[1, 3, 6, 12].map((count) => ({ count, unit: "hour" as const })),
	...[1, 2].map((count) => ({ count, unit: "day" as const })),
	...[1, 2].map((count) => ({ count, unit: "week" as const })),
	...[1, 3, 6, 12, 24, 60, 120].map((count) => ({ count, unit: "month" as const })),
];

/** The smallest interval that gives at most `max` ticks over the span. */
export const autoInterval = (from: number, to: number, max = 10) =>
	AUTO.find((i) => ticks(from, to, i).length <= max) ?? AUTO.at(-1)!;
