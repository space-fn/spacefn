// What the `space` verbs share: flags, `.env`, and ending a command on its error.
import { existsSync } from "node:fs";
import { join } from "node:path";

import { Console, Effect } from "effect";
import { Flag } from "effect/cli";
import { formatSpaceError, SpaceError } from "spacefn";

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

export const describeFailure = (error: unknown): string =>
	error instanceof Error ? error.message : String(error);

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
