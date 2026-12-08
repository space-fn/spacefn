// The app's own commands: `console/monitors/summary.ts` runs as `space monitors:summary`.
// `space` only scans the folder to list them, and loads the one it runs.
import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join, relative, sep } from "node:path";

import { Console, Effect, Option } from "effect";
import { Command, Flag } from "effect/cli";
import { SpaceError } from "spacefn";
import { gen } from "spacefn/internal/codegen";
import type { ConsoleExit, ConsoleInfo } from "spacefn/internal/runtime";
import type { Plugin } from "vite";

import { envStageFlag, exitWith, loadEnvOf, report } from "./commands/kit.ts";
import { stubs } from "./load-entry.ts";
import { loadInfra, pickApp } from "./load-infra.ts";

export const CONSOLE_DIR = "console";

export interface ConsoleFile {
	/** E.g. `monitors:summary`. */
	readonly name: string;
	/** E.g. `console/monitors/summary.ts`. */
	readonly file: string;
}

const CODE = /\.(?:[cm]?[jt]s)$/;
export const SEGMENT = /^[a-z][a-z0-9-]*$/;

/** The commands in `console/`: each code file, its folders and name joined by `:`. */
export const consoleFiles = async (root: string): Promise<readonly ConsoleFile[]> => {
	const dir = join(root, CONSOLE_DIR);
	if (!existsSync(dir)) return [];
	const found: ConsoleFile[] = [];
	for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
		if (!entry.isFile() || !CODE.test(entry.name) || /\.(test|spec)\.|\.d\.ts$/.test(entry.name))
			continue;
		const file = relative(root, join(entry.parentPath, entry.name)).split(sep).join("/");
		const segments = file
			.slice(CONSOLE_DIR.length + 1)
			.replace(CODE, "")
			.split("/");
		if (segments.every((segment) => SEGMENT.test(segment)))
			found.push({ name: segments.join(":"), file });
	}
	return found.sort((a, b) => a.name.localeCompare(b.name, "en"));
};

const loadError = (file: string, cause: unknown) =>
	new SpaceError({
		code: "CONSOLE_LOAD",
		message: `Could not load ${file}: ${cause instanceof Error ? cause.message : String(cause)}`,
		hint: "Its default export is a Console.command from spacefn.",
		file,
	});

const RUNNER = "\0space:console-runner";

/** Imports `code` as a module of `root`, through Vite, with `plugins`. */
export const runnerModule = <T>(
	root: string,
	file: string,
	code: string,
	plugins: readonly Plugin[],
) =>
	Effect.tryPromise({
		try: async () => {
			const { runnerImport } = await import("vite");
			const runner: Plugin = {
				name: "spacefn:console-runner",
				enforce: "pre",
				resolveId: (id) => (id === RUNNER ? RUNNER : undefined),
				load: (id) => (id === RUNNER ? code : undefined),
			};
			const { module } = await runnerImport<T>(RUNNER, {
				root,
				configFile: false,
				logLevel: "silent",
				plugins: [runner, ...plugins],
			});
			return module;
		},
		catch: (cause) => loadError(file, cause),
	});

export const importOf = (root: string, file: string) => JSON.stringify(join(root, file));

/** What a command takes, read with the Platform stubbed: nothing runs. */
export const describeConsole = (root: string, file: string) =>
	Effect.gen(function* () {
		const module = yield* runnerModule<{ readonly info: ConsoleInfo | undefined }>(
			root,
			file,
			[
				'import { describeConsoleCommand } from "spacefn/internal/runtime";',
				`import command from ${importOf(root, file)};`,
				"export const info = describeConsoleCommand(command);",
			].join("\n"),
			[stubs],
		);
		if (module.info === undefined)
			return yield* new SpaceError({
				code: "CONSOLE_DEFAULT",
				message: `${file}'s default export is not a Console.command`,
				hint: 'export default Console.command({ run }), with Console from "spacefn".',
				file,
			});
		return module.info;
	});

/** The Bun Platform for any App: the CLI runs it locally, so its Capabilities are the local ones. */
const nodePlatform: Plugin = {
	name: "spacefn:console-platform",
	enforce: "pre",
	resolveId: (id) => (id === "spacefn/platform" ? "\0space:console-platform" : undefined),
	load: (id) =>
		id === "\0space:console-platform"
			? 'export { platform } from "spacefn/bun/runtime";\n'
			: undefined,
};

/** Runs a command with the services of its App's `entry.ts`. */
export const runConsole = (
	root: string,
	file: string,
	entry: string,
	input: Readonly<Record<string, unknown>>,
) => runInApp(root, file, `import command from ${importOf(root, file)};`, entry, input);

/**
 * Runs the command `load` imports as `command` (one of the app's, or one of
 * spacefn's own) with the services of the App's `entry.ts`.
 */
export const runInApp = (
	root: string,
	file: string,
	load: string,
	entry: string,
	input: Readonly<Record<string, unknown>>,
) =>
	Effect.gen(function* () {
		// It runs while the module loads: Vite closes the runner after, and the
		// command may still import modules, e.g. an App's Lang files.
		(globalThis as Record<string, unknown>)[INPUT] = input;
		const module = yield* runnerModule<{ readonly exit: ConsoleExit }>(
			root,
			file,
			[
				'import { runConsoleCommand } from "spacefn/internal/runtime";',
				load,
				`import entry from ${importOf(root, entry)};`,
				`export const exit = await runConsoleCommand(command, entry, globalThis[${JSON.stringify(INPUT)}]);`,
			].join("\n"),
			// workerd's modules stay stubbed: a Cloudflare App's entry may import them.
			[nodePlatform, stubs],
		).pipe(
			Effect.ensuring(Effect.sync(() => delete (globalThis as Record<string, unknown>)[INPUT])),
		);
		return module.exit;
	});

const INPUT = "__spacefnConsoleInput";

const flagOf = (flag: ConsoleInfo["flags"][number]) => {
	const base: Flag.Flag<unknown> =
		flag.type === "boolean"
			? Flag.Boolean(flag.name)
			: flag.type === "number"
				? Flag.Finite(flag.name)
				: Flag.String(flag.name);
	const described = flag.description ? Flag.withDescription(base, flag.description) : base;
	if (flag.optional) return Flag.optional(described);
	return flag.type === "boolean"
		? (described as Flag.Flag<boolean>).pipe(Flag.withDefault(false))
		: described;
};

const STAGE = "__spaceStage";

/**
 * The command `space <name>` runs: its flags from the struct, then its App's
 * entry and `run`. `--stage` picks the env file, unless a flag of its own is named so.
 */
export const consoleCommand = (root: string, { name, file }: ConsoleFile, info: ConsoleInfo) => {
	const own = info.flags.some((flag) => flag.name === "stage");
	return Command.make(
		name,
		{
			...Object.fromEntries(info.flags.map((flag) => [flag.field, flagOf(flag)])),
			...(own ? {} : { [STAGE]: envStageFlag }),
		} as Record<string, Flag.Flag<unknown>>,
		({ [STAGE]: stage, ...input }) =>
			Effect.gen(function* () {
				yield* loadEnvOf(name, root, (stage as Option.Option<string>) ?? Option.none());
				const stack = yield* loadInfra(root);
				const app = yield* pickApp(stack, info.app);
				yield* gen(root, "dev", stack);
				const exit = yield* runConsole(root, file, app.entry ?? `${app.dir}/entry.ts`, input);
				if (!exit.ok) yield* exitWith(exit.error);
			}).pipe(Effect.catch(report)),
	).pipe(Command.withDescription(info.description ?? `${file}`));
};

/** A command `space` lists but won't run: it only loads the one named on the command line. */
export const listedConsoleCommand = ({ name, file }: ConsoleFile) =>
	Command.make(name, {}, () => Console.log(`space ${name}: ${file}`)).pipe(
		Command.withDescription(`${file} (the app's)`),
	);

export const consoleCommands = (
	root: string,
	files: readonly ConsoleFile[],
	running: string | undefined,
) =>
	Effect.forEach(files, (file) =>
		file.name === running
			? Effect.map(describeConsole(root, file.file), (info) => consoleCommand(root, file, info))
			: Effect.succeed(listedConsoleCommand(file)),
	);

/** `space list`: the verbs grouped by their prefix (`make:*` together), then the app's commands. */
export const formatList = (
	builtins: readonly { readonly name: string; readonly description: string | undefined }[],
	own: readonly ConsoleFile[],
	hidden: readonly ConsoleFile[] = [],
) => {
	const rows = (entries: readonly (readonly [string, string])[]) => {
		const width = Math.max(...entries.map(([name]) => name.length));
		return entries.map(([name, description]) => `  ${name.padEnd(width)}  ${description}`);
	};
	const groups = new Map<string, [string, string][]>();
	for (const { name, description } of [...builtins].sort((a, b) =>
		a.name.localeCompare(b.name, "en"),
	)) {
		const group = name.includes(":") ? name.slice(0, name.indexOf(":")) : "";
		groups.set(group, [...(groups.get(group) ?? []), [name, description ?? ""]]);
	}
	const lines = [...groups.entries()]
		.sort(([a], [b]) => a.localeCompare(b, "en"))
		.flatMap(([group, entries]) => [group === "" ? "space" : ` ${group}`, ...rows(entries)]);
	return [
		...lines,
		"",
		"The app's, in console/",
		...(own.length === 0
			? ["  (none: make one with space make:console <name>)"]
			: rows(own.map(({ name, file }) => [name, file]))),
		...hidden.map(
			({ name, file }) => `  ! ${file} never runs: space ${name} is a built-in verb. Rename it.`,
		),
	].join("\n");
};
