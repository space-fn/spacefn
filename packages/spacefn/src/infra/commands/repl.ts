// `space repl`: a prompt on the App's services, run in the CLI (ADR 0026).
// In dev it opens the local databases; with --stage, a stage's Postgres or
// libSQL, read-only unless --write.
import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join, relative } from "node:path";

import { Console, Effect, Option } from "effect";
import { Command, Flag, Prompt } from "effect/cli";
import { SpaceError } from "spacefn";
import { gen, loadPlan, type AppPlan, type PlannedDb } from "spacefn/internal/codegen";
import type { ConsoleExit } from "spacefn/internal/runtime";
import type { Plugin } from "vite";

import { importOf, runnerModule } from "../console.ts";
import { dbTarget, localSqliteFile } from "../db.ts";
import { stubs } from "../load-entry.ts";
import { loadInfra, pickApp } from "../load-infra.ts";
import { appFlag, envStageFlag, exitWith, loadEnvOf, report } from "./kit.ts";

/** The files of a module whose exports are in scope: its Models, Jobs, Events, Mailables and Policies. */
export const SCOPE_FILES = ["models", "jobs", "events", "mail", "policies"] as const;

/** Drivers the CLI reaches with a stage's env. D1 needs its HTTP API, DO SQLite lives in each object. */
const STAGE_DRIVERS: ReadonlySet<PlannedDb["driver"]> = new Set(["postgres", "neon", "libsql"]);

/** The local file `space dev` keeps for these drivers, on Cloudflare. */
const LOCAL_FILE_DRIVERS: ReadonlySet<PlannedDb["driver"]> = new Set(["d1", "durable-object"]);

/** Stages that ask once before the session starts. */
export const isProduction = (stage: string) => /^prod(?:uction)?$/i.test(stage);

/** The databases `--stage` can't reach, as an error that names them. */
export const stageError = (dbs: readonly Pick<PlannedDb, "name" | "driver">[]) => {
	const unreachable = dbs.filter((db) => !STAGE_DRIVERS.has(db.driver));
	if (unreachable.length === 0) return undefined;
	return new SpaceError({
		code: "REPL_STAGE",
		message: `space repl --stage reaches Postgres and libSQL only: ${unreachable
			.map((db) => `${db.name} uses ${db.driver}`)
			.join(", ")}`,
		hint: "Run space repl without --stage for the local database. Remote D1 is not supported yet.",
	});
};

/** The `.ts` files of `modules/*` whose exports the session has in scope, from the root. */
export const scopeFiles = async (root: string): Promise<readonly string[]> => {
	const dir = join(root, "modules");
	if (!existsSync(dir)) return [];
	const modules = (await readdir(dir, { withFileTypes: true }))
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name)
		.sort();
	return modules.flatMap((module) =>
		SCOPE_FILES.map((file) => `modules/${module}/${file}.ts`).filter((file) =>
			existsSync(join(root, file)),
		),
	);
};

const SESSION = "__spacefnRepl";

/** `spacefn/platform` for the session: the Node Platform, with the databases the CLI opens. */
const replPlatformPlugin: Plugin = {
	name: "spacefn:repl-platform",
	enforce: "pre",
	resolveId: (id) => (id === "spacefn/platform" ? "\0space:repl-platform" : undefined),
	load: (id) =>
		id === "\0space:repl-platform"
			? [
					'import { replPlatform } from "spacefn/node/runtime";',
					`export const platform = replPlatform(globalThis[${JSON.stringify(SESSION)}].session);`,
				].join("\n")
			: undefined,
};

interface Opened {
	readonly files: Readonly<Record<string, string>>;
	readonly lines: readonly string[];
}

/** Where each database of the session is, for the banner; the local files of D1 and DO SQLite. */
const openDbs = (root: string, plan: AppPlan, stage: Option.Option<string>) =>
	Effect.gen(function* () {
		const files: Record<string, string> = {};
		const lines: string[] = [];
		for (const db of plan.db) {
			if (Option.isNone(stage) && LOCAL_FILE_DRIVERS.has(db.driver)) {
				const found = yield* Effect.promise(() => localSqliteFile(root, db));
				if (!found)
					return yield* new SpaceError({
						code: "REPL_LOCAL_DB",
						message: `No local file for the ${db.name} database (${db.driver}) yet`,
						hint: "Run space dev once: it creates the file and migrates it.",
					});
				files[db.name] = found.file;
				const of = found.of > 1 ? `, the newest of ${found.of} objects` : "";
				lines.push(`  ${db.name}: ${relative(root, found.file)}${of}`);
			} else
				lines.push(
					`  ${db.name}: ${dbTarget(db, Option.isSome(stage) ? "cloudflare" : plan.platform, root)}`,
				);
		}
		return { files, lines } satisfies Opened;
	});

const confirmProduction = (stage: string) =>
	Effect.gen(function* () {
		if (!process.stdin.isTTY)
			return yield* exitWith(
				`space repl: --stage ${stage} asks before it starts; run it in a terminal`,
			);
		return yield* Prompt.Confirm({ message: `Open a session on ${stage}?` });
	}).pipe(Effect.catchTag("QuitError", () => Effect.succeed(false)));

export const replCommand = Command.make(
	"repl",
	{
		app: appFlag,
		stage: envStageFlag,
		write: Flag.Boolean("write").pipe(
			Flag.withDescription("Let a --stage session change data. Default: read-only"),
			Flag.withDefault(false),
		),
	},
	({ app: appName, stage, write }) =>
		Effect.gen(function* () {
			const root = process.cwd();
			if (write && Option.isNone(stage))
				return yield* exitWith(
					"space repl: --write is for a --stage session; dev is never read-only",
				);
			yield* loadEnvOf("repl", root, stage);
			const stack = yield* loadInfra(root);
			const app = yield* pickApp(stack, Option.getOrUndefined(appName));
			yield* gen(root, "dev", stack);
			const plan = (yield* loadPlan(root, "dev", stack)).find((p) => p.name === app.name)!;
			if (Option.isSome(stage)) {
				const error = stageError(plan.db);
				if (error) return yield* error;
				if (isProduction(stage.value) && !(yield* confirmProduction(stage.value)))
					return yield* Console.log("space repl: not started");
			}
			const opened = yield* openDbs(root, plan, stage);
			const files = yield* Effect.promise(() => scopeFiles(root));
			const where = Option.match(stage, {
				onNone: () => "dev",
				onSome: (s) => `stage ${s}, ${write ? "read-write" : "read-only"}`,
			});
			const banner = [
				`space repl: ${app.name} (${where})`,
				...(opened.lines.length ? ["Databases:", ...opened.lines] : []),
			].join("\n");
			const session = {
				session: { files: opened.files, stage: Option.isSome(stage), readOnly: !write },
			};
			(globalThis as Record<string, unknown>)[SESSION] = session;
			const entry = plan.entry;
			const module = yield* runnerModule<{ readonly exit: ConsoleExit }>(
				root,
				entry,
				[
					'import { Effect } from "effect";',
					'import { runRepl } from "spacefn/node/runtime";',
					`import entry from ${importOf(root, entry)};`,
					...files.map((file, i) => `import * as m${i} from ${importOf(root, file)};`),
					`const modules = [${files.map((file, i) => `[${JSON.stringify(file)}, m${i}]`).join(", ")}];`,
					`export const exit = await runRepl(entry, { modules, globals: { Effect }, banner: ${JSON.stringify(banner)} });`,
				].join("\n"),
				// workerd's modules stay stubbed: a Cloudflare App's entry may import them.
				[replPlatformPlugin, stubs],
			).pipe(
				Effect.ensuring(Effect.sync(() => delete (globalThis as Record<string, unknown>)[SESSION])),
			);
			if (!module.exit.ok) return yield* exitWith(module.exit.error);
		}).pipe(Effect.catch(report)),
).pipe(
	Command.withDescription(
		"A prompt on the App's services: run Effects, yield* Models. --stage for a stage's Postgres or libSQL",
	),
);
