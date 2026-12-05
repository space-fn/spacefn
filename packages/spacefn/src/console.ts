/**
 * `Console.command`: a command of the app's own, run by `space`. A file in
 * `console/` default-exports one, and its path names it:
 * `console/monitors/summary.ts` runs as `space monitors:summary`.
 *
 * ```ts
 * export default Console.command({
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
import { SpaceError, formatSpaceError } from "./errors.ts";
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
		readonly run: (args: A) => Effect.Effect<unknown, unknown, R>;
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

export const Console = { command } as const;

/** `space feature:activate` and `feature:deactivate`: sets a Feature by name on the App's Kv. */
export const featureCommand = command({
	args: Schema.Struct({
		name: Schema.String,
		for: Schema.optional(Schema.String),
		active: Schema.Boolean,
	}),
	run: ({ name, for: scope, active }) => setByName(name, scope, active),
});

/** `space lang:set`: sets or drops an Override on the App's Kv, for a Locale and key its Lang files have. */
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
					hint: `Its Locales are ${module.locales.join(", ")}. Add one with space lang:add ${locale}.`,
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
			Effect.flatMap((decoded) => run(decoded)),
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
