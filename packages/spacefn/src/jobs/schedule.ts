import { Effect, Exit, Option, Predicate } from "effect";

import { RateLimiter } from "../services/rate-limiter.ts";
import type { AnyJob, DispatchOptions } from "./job.ts";

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const DAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

interface Field {
	readonly min: number;
	readonly max: number;
	/** Names for the values from `min` on, e.g. JAN for 1. */
	readonly names?: readonly string[];
}

const FIELDS: readonly Field[] = [
	{ min: 0, max: 59 },
	{ min: 0, max: 23 },
	{ min: 1, max: 31 },
	{ min: 1, max: 12, names: MONTHS },
	// 7 is Sunday too.
	{ min: 0, max: 7, names: DAYS },
];

/** The values a field allows, or undefined when it is malformed. */
const parseField = (text: string, field: Field): Set<number> | undefined => {
	const value = (part: string) => {
		const named = field.names?.indexOf(part.toUpperCase()) ?? -1;
		if (named >= 0) return field.min + named;
		if (!/^\d+$/.test(part)) return undefined;
		const n = Number(part);
		return n >= field.min && n <= field.max ? n : undefined;
	};
	const values = new Set<number>();
	for (const item of text.split(",")) {
		const [range = "", stepText, ...rest] = item.split("/");
		const step = stepText === undefined ? 1 : /^\d+$/.test(stepText) ? Number(stepText) : 0;
		if (rest.length > 0 || step < 1) return undefined;
		let from: number | undefined;
		let to: number | undefined;
		if (range === "*") [from, to] = [field.min, field.max];
		else {
			const [a = "", b, ...more] = range.split("-");
			if (more.length > 0) return undefined;
			from = value(a);
			// `5/15` means from 5 to the end, every 15.
			to = b === undefined ? (stepText === undefined ? from : field.max) : value(b);
		}
		if (from === undefined || to === undefined || from > to) return undefined;
		for (let n = from; n <= to; n += step) values.add(n);
	}
	return values;
};

interface ParsedSchedule {
	readonly fields: readonly Set<number>[];
}

/**
 * Whether both day fields are set. Cron runs such a schedule on a day matching
 * either, but which fields count as set differs between crons, and EventBridge
 * takes only one of the two, so no Platform is given one.
 */
const namesBothDays = (schedule: string): boolean => {
	const texts = schedule.split(" ");
	return texts.length === 5 && texts[2] !== "*" && texts[4] !== "*";
};

const parseSchedule = (schedule: string): ParsedSchedule | undefined => {
	const texts = schedule.split(" ");
	if (texts.length !== 5) return undefined;
	const fields: Set<number>[] = [];
	for (const [i, text] of texts.entries()) {
		const values = parseField(text, FIELDS[i]!);
		if (!values) return undefined;
		fields.push(values);
	}
	if (namesBothDays(schedule)) return undefined;
	if (fields[4]!.delete(7)) fields[4]!.add(0);
	return { fields };
};

/** Whether `schedule` (whitespace already collapsed) is a five-field expression this runs. */
export const isValidSchedule = (schedule: string): boolean => parseSchedule(schedule) !== undefined;

/** Whether a five-field schedule fires in the UTC minute of `at`. */
export const cronMatches = (schedule: string, at: Date): boolean => {
	const parsed = parseSchedule(schedule);
	if (!parsed) return false;
	const [minute, hour, dayOfMonth, month, dayOfWeek] = parsed.fields as [
		Set<number>,
		Set<number>,
		Set<number>,
		Set<number>,
		Set<number>,
	];
	// One of the day fields is `*`, so both hold on the days the other names.
	return (
		minute.has(at.getUTCMinutes()) &&
		hour.has(at.getUTCHours()) &&
		month.has(at.getUTCMonth() + 1) &&
		dayOfMonth.has(at.getUTCDate()) &&
		dayOfWeek.has(at.getUTCDay())
	);
};

const ScheduledTypeId = "~spacefn/Scheduled";

/** A task of the App's `schedule`: when it runs, as a UTC cron expression, and what runs. */
export interface Scheduled<R = any> {
	readonly [ScheduledTypeId]: typeof ScheduledTypeId;
	/** Its five-field cron expression in UTC, as of when the App loaded. */
	readonly cron: string;
	/**
	 * Every UTC expression it has in a year: one, or one per offset of its
	 * timezone (two with daylight saving time). The Platform triggers on each,
	 * and `runSchedule` runs the task on the one that is right that day.
	 */
	readonly crons: readonly string[];
	/** The expression as given, in its own timezone. */
	readonly expression: string;
	/** What logs and spans call it: the Job's name, or `run`'s `name`. */
	readonly name: string;
	/** The timezone it was given in, if any. */
	readonly timezone: string | undefined;
	readonly effect: Effect.Effect<void, unknown, R>;
}

export const isScheduled = (value: unknown): value is Scheduled =>
	Predicate.hasProperty(value, ScheduledTypeId);

export type ScheduledRequirements<S> = S extends Scheduled<infer R> ? R : never;

/** A schedule being built: give it a timezone, then what it runs. */
export interface ScheduleBuilder {
	/** The cron expression so far, in the schedule's own timezone. */
	readonly expression: string;
	/**
	 * Reads the times in `timezone` (an IANA name such as `"Asia/Yangon"`).
	 * The Platforms trigger in UTC, so a timezone with daylight saving time gets
	 * a trigger per offset, and the task runs on the one that is right that day.
	 */
	readonly timezone: (timezone: string) => ScheduleBuilder;
	/** Runs `effect` on the schedule, inline. */
	readonly run: <E, R>(
		effect: Effect.Effect<void, E, R>,
		options?: { readonly name?: string },
	) => Scheduled<R>;
	/** Queues `job` on the schedule, with `payload`. */
	readonly dispatch: <J extends AnyJob>(
		job: J,
		...payload: J extends { dispatch(payload: infer P, options?: DispatchOptions): any }
			? {} extends P
				? [payload?: P]
				: [payload: P]
			: never
	) => Scheduled<
		J extends { dispatch(...args: any[]): Effect.Effect<any, any, infer R> } ? R : never
	>;
}

/** Minutes east of UTC that `timezone` is at `at`, e.g. 390 for Asia/Yangon. */
export const timezoneOffset = (timezone: string, at: Date): number => {
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone: timezone,
		hourCycle: "h23",
		year: "numeric",
		month: "numeric",
		day: "numeric",
		hour: "numeric",
		minute: "numeric",
	}).formatToParts(at);
	const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
	const local = Date.UTC(
		part("year"),
		part("month") - 1,
		part("day"),
		part("hour"),
		part("minute"),
	);
	const utc = Date.UTC(
		at.getUTCFullYear(),
		at.getUTCMonth(),
		at.getUTCDate(),
		at.getUTCHours(),
		at.getUTCMinutes(),
	);
	return Math.round((local - utc) / 60_000);
};

const WEEK = 7 * 24 * 60 * 60_000;

/** The offsets `timezone` has in the year after `from`: one, or two with daylight saving time. */
export const timezoneOffsets = (timezone: string, from: Date): number[] => {
	const offsets = new Set<number>();
	for (let week = 0; week <= 53; week++)
		offsets.add(timezoneOffset(timezone, new Date(from.getTime() + week * WEEK)));
	return [...offsets];
};

const list = (values: Iterable<number>) => [...values].sort((a, b) => a - b).join(",");

/**
 * Converts a cron expression read in a timezone `offset` minutes east of UTC
 * to UTC. Minutes and hours shift; when that crosses midnight, a day of the
 * week shifts with it. A day of the month or several minutes with whole hours
 * can't be shifted, and throw.
 */
export const toUtc = (expression: string, offset: number): string => {
	if (offset === 0) return expression;
	const parsed = parseSchedule(expression);
	if (!parsed) throw new Error(`Schedule "${expression}" is not a valid cron expression`);
	const [, hourText, dom, month, dow] = expression.split(" ") as [
		string,
		string,
		string,
		string,
		string,
	];
	const minutes = [...parsed.fields[0]!];
	if (hourText === "*") {
		if (offset % 60 === 0) return expression;
		const shifted = minutes.map((m) => (((m - offset) % 60) + 60) % 60);
		return [list(shifted), hourText, dom, month, dow].join(" ");
	}
	const unsupported = (why: string) =>
		new Error(
			`Schedule "${expression}" can't be converted to UTC: ${why}. Give it in UTC instead.`,
		);
	if (minutes.length !== 1 && offset % 60 !== 0) throw unsupported("it has several minutes");
	const hours = [...parsed.fields[1]!];
	const shifts = new Set<number>();
	const utcMinutes = new Set<number>();
	const utcHours = new Set<number>();
	for (const h of hours)
		for (const m of minutes) {
			const total = h * 60 + m - offset;
			shifts.add(Math.floor(total / 1440));
			const inDay = ((total % 1440) + 1440) % 1440;
			utcHours.add(Math.floor(inDay / 60));
			utcMinutes.add(inDay % 60);
		}
	if (shifts.size !== 1) throw unsupported("its hours fall on different UTC days");
	const shift = [...shifts][0]!;
	let utcDow = dow;
	if (shift !== 0) {
		if (dom !== "*")
			throw unsupported("it names a day of the month and moves to another day in UTC");
		if (dow !== "*") utcDow = list([...parsed.fields[4]!].map((d) => (((d + shift) % 7) + 7) % 7));
	}
	return [list(utcMinutes), list(utcHours), dom, month, utcDow].join(" ");
};

const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/;

const time = (at: string): [number, number] => {
	const match = TIME.exec(at);
	if (!match) throw new Error(`"${at}" is not a time: use HH:MM, e.g. "03:00"`);
	return [Number(match[1]), Number(match[2])];
};

const builder = (expression: string, timezone: string | undefined): ScheduleBuilder => {
	const scheduled = <R>(name: string, effect: Effect.Effect<void, unknown, R>): Scheduled<R> => {
		const now = new Date();
		const crons =
			timezone === undefined
				? [expression]
				: [...new Set(timezoneOffsets(timezone, now).map((offset) => toUtc(expression, offset)))];
		return {
			[ScheduledTypeId]: ScheduledTypeId,
			cron: timezone === undefined ? expression : toUtc(expression, timezoneOffset(timezone, now)),
			crons,
			expression,
			name,
			timezone,
			effect,
		};
	};
	return {
		expression,
		timezone: (tz) => {
			timezoneOffset(tz, new Date()); // throws on an unknown timezone
			return builder(expression, tz);
		},
		run: (effect, options) => scheduled(options?.name ?? `schedule ${expression}`, effect),
		dispatch: ((job: AnyJob, payload?: unknown) =>
			scheduled(job.tag, job.dispatch((payload ?? {}) as never))) as ScheduleBuilder["dispatch"],
	};
};

/** A cron expression: five fields, in UTC unless given a `.timezone(...)`. */
const cron = (expression: string): ScheduleBuilder => {
	const normalized = expression.trim().split(/\s+/).join(" ");
	if (namesBothDays(normalized))
		throw new Error(
			`Schedule "${expression}" sets both the day of the month and the day of the week. Set one and leave the other as *: use two schedules for either day, or check the other in the task for both`,
		);
	if (!isValidSchedule(normalized))
		throw new Error(
			`Schedule "${expression}" is not a valid cron expression: five fields, minute hour day-of-month month day-of-week`,
		);
	return builder(normalized, undefined);
};

const DAY_NAMES = {
	sunday: 0,
	monday: 1,
	tuesday: 2,
	wednesday: 3,
	thursday: 4,
	friday: 5,
	saturday: 6,
};

/**
 * When the App's scheduled tasks run, for the `schedule` of its `entry.ts`.
 * Cloudflare triggers them with cron triggers; Node runs them in-process.
 *
 * ```ts
 * schedule: [
 *   Schedule.dailyAt("03:00").timezone("Asia/Yangon").run(Sessions.deleteExpired),
 *   Schedule.everyFiveMinutes().dispatch(CheckMonitors),
 * ],
 * ```
 */
export const Schedule = {
	cron,
	everyMinute: () => cron("* * * * *"),
	everyFiveMinutes: () => cron("*/5 * * * *"),
	everyTenMinutes: () => cron("*/10 * * * *"),
	everyFifteenMinutes: () => cron("*/15 * * * *"),
	everyThirtyMinutes: () => cron("*/30 * * * *"),
	hourly: () => cron("0 * * * *"),
	/** At `minute` past every hour. */
	hourlyAt: (minute: number) => cron(`${minute} * * * *`),
	daily: () => cron("0 0 * * *"),
	/** At `time` (HH:MM) every day. */
	dailyAt: (at: string) => {
		const [hour, minute] = time(at);
		return cron(`${minute} ${hour} * * *`);
	},
	/** At `time` (HH:MM) every `day`. */
	weeklyOn: (day: keyof typeof DAY_NAMES, at = "00:00") => {
		const [hour, minute] = time(at);
		return cron(`${minute} ${hour} * * ${DAY_NAMES[day]}`);
	},
	/** At `time` (HH:MM) on day `day` of every month. */
	monthlyOn: (day: number, at = "00:00") => {
		const [hour, minute] = time(at);
		return cron(`${minute} ${hour} ${day} * *`);
	},
} as const;

/**
 * A task's UTC cron expression at `at`: for one with a timezone, the
 * expression under the offset the timezone has then.
 */
export const cronAt = (task: Scheduled, at: Date): string =>
	task.timezone === undefined
		? task.cron
		: toUtc(task.expression, timezoneOffset(task.timezone, at));

/**
 * Runs every task whose UTC cron expression at `at` (when the trigger fired)
 * is `cron`, at once, each in a `schedule.run` span. A task with a timezone
 * has a trigger per offset and runs on the one that is right at `at`, so it
 * keeps its local time through daylight saving changes. One failing doesn't
 * stop the others; if any failed, the run dies after all finish, so the
 * Platform records it as failed.
 */
export const runSchedule = (
	tasks: ReadonlyArray<Scheduled>,
	cron: string,
	at: Date = new Date(),
): Effect.Effect<void, never, any> => {
	const due = tasks.filter((task) => cronAt(task, at) === cron);
	return Effect.forEach(
		due,
		({ name, effect }) =>
			effect.pipe(
				Effect.tapCause((cause) => Effect.logError(`Scheduled ${name} failed`, cause)),
				Effect.withSpan(`Schedule ${name}`, {
					attributes: { "schedule.task": name, "schedule.cron": cron },
				}),
				Effect.exit,
			),
		{ concurrency: "unbounded" },
	).pipe(
		Effect.flatMap((exits) => {
			const failed = due.filter((_, i) => Exit.isFailure(exits[i]!));
			return failed.length === 0
				? Effect.void
				: Effect.die(
						new Error(`Scheduled tasks failed: ${failed.map((task) => task.name).join(", ")}`),
					);
		}),
		Effect.withSpan("schedule", {
			attributes: { "schedule.cron": cron, "schedule.tasks": due.length },
		}),
	);
};

/** How long a trigger's claim is kept: far longer than a Platform takes to deliver it again. */
const CLAIM_MILLIS = 60 * 60_000;

/**
 * {@link runSchedule}, once for the trigger of `cron` at `at`: a Platform may
 * deliver a trigger twice, and the second finds the first's claim in the
 * RateLimiter and runs nothing. `at` must be the time the trigger was for, the
 * same on each delivery. With no RateLimiter, or one that can't answer, the
 * tasks run: twice is better than never.
 */
export const runScheduleOnce = (
	tasks: ReadonlyArray<Scheduled>,
	cron: string,
	at: Date,
): Effect.Effect<void, never, any> =>
	Effect.gen(function* () {
		const limiter = yield* Effect.serviceOption(RateLimiter);
		if (Option.isSome(limiter)) {
			const key = `space:schedule:${cron}:${at.getTime()}`;
			const hit = yield* Effect.exit(limiter.value.hit(key, CLAIM_MILLIS));
			if (Exit.isFailure(hit))
				yield* Effect.logWarning(
					`The schedule's ${cron} wasn't claimed, so it may run twice`,
					hit.cause,
				);
			else if (hit.value.count > 1)
				return yield* Effect.logWarning(
					`The schedule's ${cron} at ${at.toISOString()} was delivered again, so not run again`,
				);
		}
		yield* runSchedule(tasks, cron, at);
	});

/** The distinct UTC cron expressions of `tasks`: the Platform's triggers. */
export const scheduleCrons = (tasks: ReadonlyArray<Scheduled>): string[] => [
	...new Set(tasks.flatMap((task) => task.crons ?? [task.cron])),
];

const CLOUDFLARE_DAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

/**
 * A UTC cron expression as a Cloudflare cron trigger. Cloudflare counts the
 * days of the week from 1 for Sunday, where cron (and spacefn) count from 0,
 * so the days are written as names, which mean the same on both.
 */
export const cloudflareCron = (cron: string): string => {
	const fields = cron.trim().split(/\s+/);
	const days = fields[4];
	if (fields.length !== 5 || days === undefined || days === "*") return fields.join(" ");
	const parsed = parseSchedule(fields.join(" "));
	if (!parsed) return fields.join(" ");
	const names = [...parsed.fields[4]!].sort((a, b) => a - b).map((day) => CLOUDFLARE_DAYS[day]);
	return [...fields.slice(0, 4), names.join(",")].join(" ");
};
