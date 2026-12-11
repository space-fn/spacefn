import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

import { Effect } from "effect";
import { SpaceError } from "spacefn/internal/runtime";

import { INFRA_FILE } from "./load-infra.ts";
import { packageDir, run } from "./process.ts";
import { DEPLOYING } from "./variables.ts";

export type AlchemyCommand = "dev" | "deploy" | "destroy";

/** How `space dev --port` reaches the Stack, which gives the first App that port and the next ones the ports after it. */
export const DEV_PORT = "SPACE_DEV_PORT";
/** The App `space dev --app` runs on Cloudflare, for the Stack to run it alone. */
export const DEV_APP = "SPACE_DEV_APP";

export interface AlchemyOptions {
	/** Default: Alchemy's own (`$ALCHEMY_STAGE`, else `dev_$USER`) for dev, `prod` otherwise. */
	readonly stage?: string | undefined;
	/** Approve without a prompt, for CI. */
	readonly yes?: boolean;
	/** The dev server's port, for the Stack to read. */
	readonly port?: number | undefined;
	/** The one App dev runs (and Observe, if it reports there); default every App. */
	readonly app?: string | undefined;
}

/**
 * The env file a command loads, from the app root: `.env` for dev; for a
 * deploy or destroy `.env.<stage>` if there is one, never `.env`, so local
 * values don't reach production. CI usually sets variables in the environment.
 */
export const envFileFor = (
	root: string,
	command: AlchemyCommand,
	stage: string,
): string | undefined => {
	const file = command === "dev" ? ".env" : `.env.${stage}`;
	return existsSync(join(root, file)) ? file : undefined;
};

/**
 * The env file's values the environment doesn't already have, for the Stack's
 * process. Alchemy's `--env-file` reaches `process.env` only under `dev`,
 * and the Stack reads an App's variables from there.
 */
export const envFileValues = (
	root: string,
	command: AlchemyCommand,
	stage: string,
	environment: Readonly<Record<string, string | undefined>> = process.env,
): Record<string, string> => {
	const file = envFileFor(root, command, stage);
	if (!file) return {};
	const values = parseEnv(readFileSync(join(root, file), "utf8")) as Record<string, string>;
	return Object.fromEntries(
		Object.entries(values).filter(([name]) => environment[name] === undefined),
	);
};

export const stageFor = (command: AlchemyCommand, options: AlchemyOptions): string | undefined =>
	options.stage ?? (command === "dev" ? undefined : "prod");

/** The arguments for Alchemy's CLI on the app's Stack, `infra/app.ts`, run from the app root. */
export const alchemyArgs = (
	root: string,
	command: AlchemyCommand,
	options: AlchemyOptions = {},
) => {
	const stage = stageFor(command, options);
	const envFile = envFileFor(root, command, stage ?? "dev");
	return [
		command,
		INFRA_FILE,
		...(stage ? ["--stage", stage] : []),
		...(envFile ? ["--env-file", envFile] : []),
		...(options.yes && command !== "dev" ? ["--yes", "--no-input"] : []),
	];
};

/**
 * Alchemy's CLI script: the app's own Alchemy, which `infra/app.ts`
 * imports, else the one spacefn came with.
 */
export const alchemyCli = (root: string): string => {
	const dir =
		packageDir(root, "alchemy") ??
		packageDir(fileURLToPath(new URL(".", import.meta.url)), "alchemy");
	if (!dir) throw new Error("Alchemy isn't installed: add alchemy to the app's devDependencies.");
	return join(dir, "bin", "cli.js");
};

/** Why `localhost:port` can't be listened on, if it can't. */
const listenError = (port: number) =>
	new Promise<string | undefined>((done) => {
		const server = createServer();
		server.once("error", (error: NodeJS.ErrnoException) =>
			done(error.code === "EADDRINUSE" ? "it's in use" : error.message),
		);
		server.listen(port, "localhost", () => server.close(() => done(undefined)));
	});

/**
 * Fails when `space dev --port` can't be honored. Checked before Alchemy runs,
 * which keeps running with nothing served when it can't have the port.
 */
export const checkDevPort = Effect.fn(function* (port: number | undefined) {
	if (port === undefined) return;
	if (port < 0 || port > 65_535)
		return yield* new SpaceError({
			code: "DEV_PORT_INVALID",
			message: `--port ${port} isn't a port: it's 0 to 65535`,
		});
	const reason = yield* Effect.promise(() => listenError(port));
	if (reason)
		return yield* new SpaceError({
			code: "DEV_PORT_UNAVAILABLE",
			message: `Can't serve on port ${port}: ${reason}`,
			hint: "Stop what's using it, or give --port another one.",
		});
});

/** Runs Alchemy for the app at `root` and returns its exit code. */
export const runAlchemy = (root: string, command: AlchemyCommand, options: AlchemyOptions = {}) =>
	run(process.execPath, [alchemyCli(root), ...alchemyArgs(root, command, options)], {
		cwd: root,
		env: {
			...envFileValues(root, command, stageFor(command, options) ?? "dev"),
			...(command === "deploy" ? { [DEPLOYING]: "1" } : {}),
			...(options.port === undefined ? {} : { [DEV_PORT]: String(options.port) }),
			...(command === "dev" && options.app !== undefined ? { [DEV_APP]: options.app } : {}),
		},
		// `alchemy dev` doesn't always exit on SIGTERM.
		killAfterMs: 5_000,
	});
