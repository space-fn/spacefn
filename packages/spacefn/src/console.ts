/**
 * `Console.make`: a command of the app's own, run by `space`. A file in
 * `console/` default-exports one, and its path names it:
 * `console/monitors/summary.ts` runs as `space monitors:summary`.
 *
 * ```ts
 * export default Console.make({
 *   description: "Mail the day's summary",
 *   args: Schema.Struct({ dryRun: Schema.optional(Schema.Boolean) }),
 *   app: Admin,
 *   run: ({ dryRun }) => Effect.gen(function* () { ... }),
 * });
 * ```
 */
import { Cause, Effect, Exit, Layer, Option, Predicate, Schema, SchemaAST } from "effect";

import type { SpaceApp } from "./app.ts";
import { appServices } from "./app.ts";
import { APP, type App, type UnlistedResources } from "./apps.ts";
import { SpaceError, formatSpaceError } from "./http/errors.ts";
import { setDown } from "./http/maintenance.ts";
import { FailedJobs } from "./jobs/failed.ts";
import { LangModules, loadMessages } from "./lang/lang.ts";
import { setOverride } from "./lang/overrides.ts";
import { setByName } from "./services/feature.ts";

export const CONSOLE = "~spacefn/console";

type AnyStruct = Schema.Struct<Schema.Struct.Fields>;

export interface ConsoleCommand<A = any, R = any> {
	readonly [CONSOLE]: {
		readonly description: string | undefined;
		readonly args: AnyStruct;
		readonly app: App | undefined;
		/** `entry` is for spacefn's own commands, such as `schedule:run`. */
		readonly run: (args: A, entry: SpaceApp) => Effect.Effect<unknown, unknown, R>;
	};
}

type Check<Missing> = [Missing] extends [never]
	? unknown
	: { readonly "app's uses is missing": Missing };

type UsesOf<P> = P extends App<string, infer U> ? U : never;

export interface ConsoleDefinition<S extends AnyStruct, P extends App | undefined, R> {
	/** What `space list` and `--help` say it does. */
	readonly description?: string;
	/** Its flags: each field is one, kebab-cased (`dryRun` is `--dry-run`). */
	readonly args?: S;
	/** The App whose services `run` gets. Optional when the Stack has one App. */
	readonly app?: P;
	readonly run: (args: S["Type"]) => Effect.Effect<unknown, unknown, R>;
}

const command = <
	const S extends AnyStruct = Schema.Struct<{}>,
	const P extends App | undefined = undefined,
	R = never,
>(
	definition: ConsoleDefinition<S, P, R> &
		Check<P extends App ? UnlistedResources<R, UsesOf<P>> : never>,
): ConsoleCommand<S["Type"], R> => ({
	[CONSOLE]: {
		description: definition.description,
		args: (definition.args ?? Schema.Struct({})) as AnyStruct,
		app: definition.app,
		run: definition.run,
	},
});

export const Console = { make: command } as const;

/** `space feature:activate` and `feature:deactivate`: sets a Feature by name on the App's Kv. */
export const featureCommand = command({
	args: Schema.Struct({
		name: Schema.String,
		for: Schema.optional(Schema.String),
		active: Schema.Boolean,
	}),
	run: ({ name, for: scope, active }) => setByName(name, scope, active),
});

/** `space down` and `space up`: takes the App down for maintenance, or brings it back, on its Kv. */
export const maintenanceCommand = command({
	args: Schema.Struct({
		down: Schema.Boolean,
		retry: Schema.optional(Schema.Number),
		secret: Schema.optional(Schema.String),
	}),
	run: ({ down, retry, secret }) =>
		setDown(
			down
				? { ...(retry === undefined ? {} : { retry }), ...(secret === undefined ? {} : { secret }) }
				: undefined,
		),
});

const failedJobs = Effect.flatMap(Effect.serviceOption(FailedJobs), (service) =>
	Option.isSome(service)
		? Effect.succeed(service.value)
		: Effect.fail(
				new SpaceError({
					code: "JOBS_FAILED",
					message: "This App's entry has no failed Jobs to read here",
					hint: "They are read from the state database of the Bun Platform: run its entry with App.entry, which puts the Platform under it. On Cloudflare pass --stage, to read the failed queues of the deployed stage.",
				}),
			),
);

const firstLine = (text: string) => text.split("\n", 1)[0]!.slice(0, 200);

/** Prints the given-up Jobs of `queue`, or of every queue, that {@link FailedJobs} reads. */
export const listFailedJobs = (queue: string | undefined) =>
	Effect.gen(function* () {
		const jobs = yield* (yield* failedJobs).list(queue);
		const lines = jobs.flatMap((job) => [
			[
				job.id,
				job.queue,
				job.job,
				job.at === undefined ? "" : new Date(job.at).toISOString(),
				job.attempts === undefined ? "" : `${job.attempts} tries`,
			]
				.filter((part) => part !== "")
				.join("  "),
			...(job.why === undefined
				? []
				: [`  ${job.why}${job.error === undefined ? "" : `: ${firstLine(job.error)}`}`]),
		]);
		const where = queue === undefined ? "" : ` on ${queue}`;
		yield* Effect.sync(() =>
			console.log(
				jobs.length === 0
					? `space jobs:failed: no failed Jobs${where}`
					: [`space jobs:failed: ${jobs.length} failed Job(s)${where}`, ...lines].join("\n"),
			),
		);
	});

/** `space jobs:failed`: lists the given-up Jobs kept on the App's failed queues. */
export const jobsFailedCommand = command({
	args: Schema.Struct({ queue: Schema.optional(Schema.String) }),
	run: ({ queue }) => listFailedJobs(queue),
});

/** Sends given-up Jobs back to their queue: the one with `id`, or all of `queue`, or all. */
export const retryFailedJobs = ({
	id,
	queue,
}: {
	readonly id?: string | undefined;
	readonly queue?: string | undefined;
}) =>
	Effect.gen(function* () {
		const sent = yield* (yield* failedJobs).retry({ id, queue });
		if (id !== undefined && sent === 0)
			return yield* new SpaceError({
				code: "JOBS_FAILED",
				message: `No failed Job has the id ${id}`,
				hint: "Run space jobs:failed for the ids.",
			});
		yield* Effect.sync(() =>
			console.log(`space jobs:retry: sent ${sent} Job(s) back to run again`),
		);
	});

/** `space jobs:retry`: sends given-up Jobs back to their queue. */
export const jobsRetryCommand = command({
	args: Schema.Struct({
		id: Schema.optional(Schema.String),
		queue: Schema.optional(Schema.String),
	}),
	run: retryFailedJobs,
});

/** Deletes given-up Jobs for good: the one with `id`, or all of `queue`. */
export const forgetFailedJobs = ({
	id,
	queue,
}: {
	readonly id?: string | undefined;
	readonly queue?: string | undefined;
}) =>
	Effect.gen(function* () {
		if (id === undefined && queue === undefined)
			return yield* new SpaceError({
				code: "JOBS_FAILED",
				message: "space jobs:forget needs to know which failed Jobs to delete",
				hint: "Pass an id, or --queue <name> for all of one queue. space jobs:failed lists them.",
			});
		const gone = yield* (yield* failedJobs).forget({ id, queue });
		if (id !== undefined && gone === 0)
			return yield* new SpaceError({
				code: "JOBS_FAILED",
				message: `No failed Job has the id ${id}`,
				hint: "Run space jobs:failed for the ids.",
			});
		yield* Effect.sync(() => console.log(`space jobs:forget: deleted ${gone} failed Job(s)`));
	});

/** `space jobs:forget`: deletes given-up Jobs for good. */
export const jobsForgetCommand = command({
	args: Schema.Struct({
		id: Schema.optional(Schema.String),
		queue: Schema.optional(Schema.String),
	}),
	run: forgetFailedJobs,
});

/**
 * `space schedule:run`: runs one of the entry's scheduled tasks now, by its name or
 * its number in the list it prints without one. The schedule's lock is not taken.
 */
export const scheduleRunCommand: ConsoleCommand<{ readonly task?: string | undefined }> = {
	[CONSOLE]: {
		description: undefined,
		args: Schema.Struct({ task: Schema.optional(Schema.String) }),
		app: undefined,
		run: ({ task }, entry) =>
			Effect.gen(function* () {
				const tasks = entry.options.schedule ?? [];
				const list = tasks.map((one, i) => `  ${i + 1}. ${one.name}  (${one.expression})`);
				if (task === undefined)
					return yield* Effect.sync(() =>
						console.log(
							tasks.length === 0
								? "space schedule:run: the App schedules nothing"
								: ["space schedule:run: pass a task's name or number", ...list].join("\n"),
						),
					);
				const found = /^\d+$/.test(task)
					? tasks[Number(task) - 1]
					: tasks.find((one) => one.name === task);
				if (!found)
					return yield* new SpaceError({
						code: "SCHEDULE_RUN",
						message: `No scheduled task is ${JSON.stringify(task)}`,
						hint:
							tasks.length === 0 ? "The App schedules nothing." : `Its tasks:\n${list.join("\n")}`,
					});
				yield* Effect.sync(() => console.log(`space schedule:run: running ${found.name}`));
				yield* found.effect;
			}),
	},
};

/** `space locale:set`: sets or drops an Override on the App's Kv, for a Locale and key its Lang files have. */
export const langSetCommand = command({
	args: Schema.Struct({
		locale: Schema.String,
		key: Schema.String,
		text: Schema.optional(Schema.String),
	}),
	run: ({ locale, key, text }) =>
		Effect.gen(function* () {
			const lang = yield* Effect.serviceOption(LangModules);
			if (Option.isNone(lang))
				return yield* new SpaceError({
					code: "LANG_OVERRIDE",
					message: "This App has no Lang files",
					hint: "Add app/lang/<locale>/<namespace>.json, e.g. app/lang/en/common.json, and run space gen.",
				});
			const module = lang.value;
			if (!module.locales.includes(locale))
				return yield* new SpaceError({
					code: "LANG_OVERRIDE",
					message: `${locale} is not a Locale of this App`,
					hint: `Its Locales are ${module.locales.join(", ")}. Add one with space locale:add ${locale}.`,
				});
			const namespace = key.slice(0, key.indexOf("."));
			const known = yield* Effect.promise(() =>
				loadMessages(module, module.defaultLocale, [namespace]),
			);
			if (!(key in known))
				return yield* new SpaceError({
					code: "LANG_OVERRIDE",
					message: `${key} is not a key of the ${module.defaultLocale} Lang files`,
					hint: "Give the Namespace and key, e.g. cart.title, as t takes them.",
				});
			yield* setOverride(locale, key, text);
		}),
});

export const isConsoleCommand = (value: unknown): value is ConsoleCommand =>
	Predicate.hasProperty(value, CONSOLE);

// What `space` runs: plain data in and out, since the CLI and the command are
// loaded by different module graphs.

export interface ConsoleFlag {
	/** The struct's field, e.g. `dryRun`. */
	readonly field: string;
	/** The flag, e.g. `dry-run`. */
	readonly name: string;
	readonly type: "boolean" | "number" | "string";
	readonly optional: boolean;
	readonly description: string | undefined;
}

export interface ConsoleInfo {
	readonly description: string | undefined;
	/** Its App's name, when it names one. */
	readonly app: string | undefined;
	readonly flags: readonly ConsoleFlag[];
}

const kebab = (field: string) =>
	field
		.replace(/([a-z0-9])([A-Z])/g, "$1-$2")
		.replace(/_/g, "-")
		.toLowerCase();

/** The flag type of an encoded field: a union of one kind (and undefined) is that kind. */
const flagType = (ast: SchemaAST.AST): ConsoleFlag["type"] => {
	const members = (SchemaAST.isUnion(ast) ? ast.types : [ast]).filter(
		(member) => !SchemaAST.isUndefined(member),
	);
	const kinds = new Set(
		members.map((member) =>
			SchemaAST.isBoolean(member) ||
			(SchemaAST.isLiteral(member) && typeof member.literal === "boolean")
				? "boolean"
				: SchemaAST.isNumber(member) ||
					  (SchemaAST.isLiteral(member) && typeof member.literal === "number")
					? "number"
					: "string",
		),
	);
	return kinds.size === 1 ? [...kinds][0]! : "string";
};

export const describeConsoleCommand = (value: unknown): ConsoleInfo | undefined => {
	if (!isConsoleCommand(value)) return undefined;
	const { description, args, app } = value[CONSOLE];
	return {
		description,
		app: app?.[APP].name,
		flags: Object.entries(args.fields).map(([field, schema]) => ({
			field,
			name: kebab(field),
			type: flagType(SchemaAST.toEncoded(schema.ast)),
			optional: SchemaAST.isOptional(schema.ast),
			description: SchemaAST.resolveDescription(schema.ast),
		})),
	};
};

/** How a console command ended: the CLI prints `error` and exits with 1. */
export type ConsoleExit = { readonly ok: true } | { readonly ok: false; readonly error: string };

/**
 * Decodes what the flags parsed, then runs the command with its App's
 * services, closing them after. Missing optional flags are left out.
 */
export const runConsoleCommand = async (
	value: ConsoleCommand,
	entry: SpaceApp,
	input: Readonly<Record<string, unknown>>,
): Promise<ConsoleExit> => {
	const { args, run } = value[CONSOLE];
	const present = Object.fromEntries(
		Object.entries(input).flatMap(([field, option]) =>
			Option.isOption(option)
				? Option.match(option, { onNone: () => [], onSome: (v) => [[field, v]] })
				: [[field, option]],
		),
	);
	const exit = await Effect.runPromiseExit(
		Schema.decodeUnknownEffect(args)(present).pipe(
			Effect.mapError(
				(issue) =>
					new SpaceError({
						code: "CONSOLE_ARGS",
						message: `Invalid arguments: ${issue.message}`,
						hint: "Run the command with --help for its flags.",
					}),
			),
			Effect.flatMap((decoded) =>
				entry.manifest.dev
					? run(decoded, entry)
					: // Deployed, the failure is also an `error` log, for the platform's logs and traces.
						run(decoded, entry).pipe(
							Effect.tapCause((cause) => Effect.logError("Command failed", cause)),
						),
			),
			Effect.provide(appServices(entry) as Layer.Layer<any, unknown>),
			Effect.scoped,
		) as Effect.Effect<unknown, unknown>,
	);
	if (Exit.isSuccess(exit)) return { ok: true };
	const error = Cause.squash(exit.cause);
	return {
		ok: false,
		error: error instanceof SpaceError ? formatSpaceError(error) : Cause.pretty(exit.cause),
	};
};
