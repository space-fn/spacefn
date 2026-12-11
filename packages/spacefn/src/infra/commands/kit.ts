// What the `space` verbs share: flags, `.env`, and ending a command on its error.
import { existsSync } from "node:fs";
import { join } from "node:path";

import { Console, Effect, Option } from "effect";
import { Flag } from "effect/cli";
import { formatSpaceError, SpaceError } from "spacefn/internal/runtime";

import { INFRA_FILE } from "../load-infra.ts";

/** Prints a SpaceError and fails the process. */
export const fail = (error: SpaceError) =>
	Console.error(formatSpaceError(error)).pipe(
		Effect.andThen(
			Effect.sync(() => {
				process.exitCode = 1;
			}),
		),
	);

/** Prints a message and fails the process. */
export const exitWith = (message: string) =>
	Console.error(message).pipe(
		Effect.andThen(
			Effect.sync(() => {
				process.exitCode = 1;
			}),
		),
	);

/** An error's message, with its causes' after it: a SqlError's own says only "Failed to execute statement". */
export const describeFailure = (error: unknown): string => {
	if (!(error instanceof Error)) return String(error);
	const cause = error.cause === undefined ? "" : describeFailure(error.cause);
	if (cause === "" || error.message.includes(cause)) return error.message;
	return cause.includes(error.message) ? cause : `${error.message}: ${cause}`;
};

/** Ends a command on its error: a SpaceError formatted, anything else by its message. */
export const report = (error: unknown) =>
	error instanceof SpaceError ? fail(error) : exitWith(`space: ${describeFailure(error)}`);

/** Ends with the exit code of a tool the CLI ran. */
export const exitCode = (code: number) =>
	Effect.sync(() => {
		if (code !== 0) process.exitCode = code;
	});

/** Loads `<root>/.env` into the environment, as Vite and Alchemy do for the app. */
export const loadDotEnv = (root: string) => {
	const file = join(root, ".env");
	if (existsSync(file)) process.loadEnvFile(file);
};

/**
 * Loads a stage's env file for a command that works on its databases and services:
 * `.env` without a stage; with one `.env.<stage>` if it is there and never
 * `.env`, as `space deploy` does, so local values don't reach that stage.
 */
export const loadStageEnv = (root: string, stage: Option.Option<string>) => {
	const file = join(root, Option.isSome(stage) ? `.env.${stage.value}` : ".env");
	if (existsSync(file)) process.loadEnvFile(file);
};

export const dbStageFlag = Flag.String("stage").pipe(
	Flag.withDescription(
		"The databases of this stage, e.g. prod: reads .env.<stage>, not .env. Default: .env",
	),
	Flag.optional,
);

/** `--stage` for a command that runs in the App: its variables come from `.env.<stage>`. */
export const envStageFlag = Flag.String("stage").pipe(
	Flag.withDescription(
		"Run with this stage's variables, e.g. prod: reads .env.<stage>, not .env. Default: .env",
	),
	Flag.optional,
);

/** Loads the env file of `--stage`, whose value must be a stage's name. */
export const loadEnvOf = (verb: string, root: string, stage: Option.Option<string>) =>
	Effect.gen(function* () {
		if (Option.isSome(stage) && !/^[\w-]+$/.test(stage.value))
			return yield* exitWith(`space ${verb}: --stage takes a stage's name, e.g. prod`);
		loadStageEnv(root, stage);
	});

export const appFlag = Flag.String("app").pipe(
	Flag.withDescription(`Which App of the Stack in ${INFRA_FILE}. Default: the only one`),
	Flag.optional,
);

export const dbFlag = Flag.String("db").pipe(
	Flag.withDescription("Only this database (a folder name in database/)"),
	Flag.optional,
);

export const stageFlag = Flag.String("stage").pipe(
	Flag.withDescription("Deployment stage, e.g. prod or staging. Default: prod (dev: yours)"),
	Flag.optional,
);

export const yesFlag = Flag.Boolean("yes").pipe(
	Flag.withAlias("y"),
	Flag.withDescription("Don't ask for approval (for CI)"),
	Flag.withDefault(false),
);
