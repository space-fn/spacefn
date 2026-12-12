#!/usr/bin/env node
import { existsSync } from "node:fs";
import { join } from "node:path";

import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Console, Effect, Fiber, Option, Result, Stream } from "effect";
import { Command, Flag } from "effect/cli";
import { gen, genPlan, watchGen, type AppConfig, type WriteResult } from "spacefn/internal/codegen";
import { formatSpaceError } from "spacefn/internal/runtime";

import { checkDevPort, envFileValues, runAlchemy } from "./alchemy.ts";
import { build, distDir } from "./build.ts";
import { checkProject, formatChecks } from "./check.ts";
import { clean, KEPT } from "./clean.ts";
import { featureActivateCommand, featureDeactivateCommand } from "./commands/feature.ts";
import {
	jobsFailedCommand,
	jobsForgetCommand,
	jobsRetryCommand,
	scheduleRunCommand,
} from "./commands/jobs.ts";
import { keyGenerateCommand } from "./commands/key.ts";
import {
	appFlag,
	describeFailure,
	exitCode,
	exitWith,
	fail,
	report,
	stageFlag,
	yesFlag,
} from "./commands/kit.ts";
import { langAddCommand, langSetCommand } from "./commands/lang.ts";
import { downCommand, upCommand } from "./commands/maintenance.ts";
import {
	dbSeedCommand,
	migrateCommand,
	migrateFreshCommand,
	migrateStatusCommand,
} from "./commands/migrate.ts";
import { newCommand } from "./commands/new.ts";
import { replCommand } from "./commands/repl.ts";
import { routeListCommand } from "./commands/route-list.ts";
import { consoleCommands, consoleFiles, formatList } from "./console.ts";
import { devNode, devNodeWithObserve, observePort, workerDevPort } from "./dev.ts";
import { docsMismatch, installDocs, loadDocs, spacefnVersion } from "./docs.ts";
import { devApp, INFRA_FILE, loadInfra, pickApp } from "./load-infra.ts";
import { generators, makeCommand } from "./make/index.ts";
import { run } from "./process.ts";
import { migrate } from "./upgrade-code.ts";
import { upgrade } from "./upgrade.ts";
import { appUrlMismatch } from "./vite.ts";

const summary = (result: WriteResult) => {
	const changes = [
		...result.written.map((file) => `  wrote   .space/${file}`),
		...result.removed.map((file) => `  removed .space/${file}`),
	];
	return changes.length === 0 ? "space gen: up to date" : ["space gen:", ...changes].join("\n");
};

const genCommand = Command.make(
	"gen",
	{
		watch: Flag.Boolean("watch").pipe(
			Flag.withAlias("w"),
			Flag.withDescription("Regenerate whenever app/, infra/ or configs/ change"),
			Flag.withDefault(false),
		),
		prod: Flag.Boolean("prod").pipe(
			Flag.withDescription("Include .prod.ts files instead of .dev.ts files"),
			Flag.withDefault(false),
		),
	},
	Effect.fn(function* ({ watch, prod }) {
		const root = process.cwd();
		const mode = prod ? "prod" : "dev";
		if (!watch)
			return yield* loadInfra(root).pipe(
				Effect.flatMap((stack) => gen(root, mode, stack)),
				Effect.flatMap((result) => Console.log(summary(result))),
				Effect.catchTag("SpaceError", fail),
			);
		yield* watchGen(root, mode, loadInfra(root)).pipe(
			Stream.runForEach((result) =>
				Result.isSuccess(result)
					? Console.log(summary(result.success))
					: Console.error(formatSpaceError(result.failure)),
			),
		);
	}),
).pipe(Command.withDescription(`Generate .space/ from app/, for the Apps in ${INFRA_FILE}`));

/** `gen`, printed, failing the command readably. Gives the Stack and its Apps' plans. */
const generate = (root: string, mode: "dev" | "prod") =>
	Effect.gen(function* () {
		const stack = yield* loadInfra(root);
		const { plans, result } = yield* genPlan(root, mode, stack);
		if (result.written.length + result.removed.length > 0) yield* Console.log(summary(result));
		return { stack, plans };
	});

const devCommand = Command.make(
	"dev",
	{
		port: Flag.Int("port").pipe(
			Flag.withAlias("p"),
			Flag.withDescription(
				"Port for the dev server, which must be free. Default: 5173, with Observe on 4318",
			),
			Flag.optional,
		),
		stage: stageFlag,
		app: appFlag,
	},
	({ port, stage, app: name }) =>
		Effect.gen(function* () {
			const root = process.cwd();
			const { stack } = yield* generate(root, "dev");
			const app = yield* devApp(stack, name);
			const asked = Option.getOrUndefined(port);
			yield* checkDevPort(asked);
			// Keep .space/ current while the dev server runs; Vite and Alchemy reload from it.
			const watcher = yield* Effect.forkChild(
				watchGen(root, "dev", loadInfra(root)).pipe(
					Stream.drop(1),
					Stream.runForEach((result) =>
						Result.isSuccess(result)
							? result.success.written.length + result.success.removed.length > 0
								? Console.log(summary(result.success))
								: Effect.void
							: Console.error(formatSpaceError(result.failure)),
					),
				),
			);
			const observe = stack.apps.find((other) => other.observe);
			const reports = app?.uses.some((used) => used.info.kind === "observe");
			if (app && observe && reports) yield* checkDevPort(observePort(asked));
			const code = yield* app
				? observe && reports
					? devNodeWithObserve(root, app, observe, asked)
					: devNode(root, app, asked)
				: Effect.andThen(
						warnAppUrl(root, stack.apps, asked, Option.getOrUndefined(stage)),
						runAlchemy(root, "dev", {
							stage: Option.getOrUndefined(stage),
							port: asked,
							app: Option.getOrUndefined(name),
						}),
					);
			yield* Fiber.interrupt(watcher);
			yield* exitCode(code);
		}).pipe(Effect.catch(report)),
).pipe(
	Command.withDescription(
		"Run the app locally: the Stack in workerd via Alchemy on Cloudflare, one App in Vite on Bun",
	),
);

/** Warns when `APP_URL`, where links in mail point, isn't where `space dev` serves an App on Cloudflare. */
const warnAppUrl = (
	root: string,
	apps: readonly AppConfig[],
	asked: number | undefined,
	stage: string | undefined,
) =>
	Effect.suspend(() => {
		const served = apps
			.filter((app) => !app.observe)
			.map((_, rank, all) => `http://localhost:${workerDevPort(asked, all.length, rank)}/`);
		const mismatch = appUrlMismatch(envFileValues(root, "dev", stage ?? "dev").APP_URL, served);
		return mismatch ? Console.warn(`space dev: ${mismatch}`) : Effect.void;
	});

const buildCommand = Command.make("build", { app: appFlag }, ({ app: name }) =>
	Effect.gen(function* () {
		const root = process.cwd();
		const app = yield* pickApp(yield* loadInfra(root), Option.getOrUndefined(name));
		// Alchemy builds the Worker with Cloudflare's Vite plugin, which only it adds.
		if (app.platform === "cloudflare")
			return yield* Console.log("space build: the Worker is built and uploaded by space deploy");
		yield* build(root, app);
		// The bundle leaves the native packages out: <dist>/server/package.json names them.
		const dist = distDir(app.out);
		yield* Console.log(
			`space build: wrote ${dist}/ (run bun install --cwd ${dist}/server once, then bun or node ${dist}/server/index.js)`,
		);
	}).pipe(Effect.catch(report)),
).pipe(
	Command.withDescription(
		"vite build with configs/vite.ts, into dist/ (dist/<app>/ in a Stack of several), for one App on Bun",
	),
);

/** Runs the build of `space build` on Bun, as `role` when one is given. */
const runBuild = (command: string, name: Option.Option<string>, role?: string) =>
	Effect.gen(function* () {
		const root = process.cwd();
		const app = yield* pickApp(yield* loadInfra(root), Option.getOrUndefined(name));
		if (app.platform === "cloudflare")
			return yield* exitWith(
				`space ${command}: an App on Cloudflare is served by its Worker (space deploy)`,
			);
		const server = join(distDir(app.out), "server", "index.js");
		if (!existsSync(join(root, server)))
			return yield* exitWith(`space ${command}: no ${server}; run space build first`);
		// On SIGTERM the server gets the 25s a deploy leaves before its 30s are up.
		yield* exitCode(
			yield* run("bun", [join(root, server)], {
				cwd: root,
				killAfterMs: 25_000,
				...(role ? { env: { SPACE_ROLE: role } } : {}),
			}),
		);
	}).pipe(Effect.catch(report));

const serveCommand = Command.make("serve", { app: appFlag }, ({ app }) =>
	runBuild("serve", app),
).pipe(
	Command.withDescription(
		"Run the build of space build on Bun: HTTP on PORT (GET /up answers its health check), the Jobs and the schedule",
	),
);

const workCommand = Command.make("work", { app: appFlag }, ({ app }) =>
	runBuild("work", app, "work"),
).pipe(
	Command.withDescription(
		"Run the Jobs and the schedule of the build of space build, without HTTP: a worker beside space serve's web (SPACE_ROLE=web)",
	),
);

const deployCommand = Command.make("deploy", { stage: stageFlag, yes: yesFlag }, ({ stage, yes }) =>
	Effect.gen(function* () {
		const root = process.cwd();
		// The Stack reads .space/[<app>/]infra.json; Vite builds in it.
		yield* generate(root, "prod");
		yield* exitCode(
			yield* runAlchemy(root, "deploy", { stage: Option.getOrUndefined(stage), yes }),
		);
	}).pipe(Effect.catch(report)),
).pipe(
	Command.withDescription(
		`alchemy deploy ${INFRA_FILE}. Variables come from .env.<stage> and the environment`,
	),
);

const destroyCommand = Command.make(
	"destroy",
	{ stage: stageFlag, yes: yesFlag },
	({ stage, yes }) =>
		Effect.gen(function* () {
			const root = process.cwd();
			yield* generate(root, "prod");
			yield* exitCode(
				yield* runAlchemy(root, "destroy", { stage: Option.getOrUndefined(stage), yes }),
			);
		}).pipe(Effect.catch(report)),
).pipe(
	Command.withDescription(
		`alchemy destroy ${INFRA_FILE}: delete everything a stage deployed, its data included`,
	),
);

const checkCommand = Command.make("check", { stage: stageFlag }, ({ stage }) =>
	Effect.gen(function* () {
		const checks = yield* Effect.promise(() =>
			checkProject(process.cwd(), Option.getOrUndefined(stage)),
		);
		yield* Console.log(formatChecks(checks));
		if (checks.some((check) => check.level === "fail")) process.exitCode = 1;
	}),
).pipe(
	Command.withDescription(
		"Check what dev and deploy need. With --stage, the variables of that stage's deploy",
	),
);

const upgradeCommand = Command.make("upgrade", {}, () =>
	upgrade(process.cwd()).pipe(Effect.catch(report)),
).pipe(
	Command.withDescription(
		"Update spacefn, its docs and Alchemy, and what they need newer, then .space/",
	),
);

const upgradeCodeCommand = Command.make("upgrade:code", {}, () =>
	Effect.gen(function* () {
		const { changed, byHand } = yield* Effect.promise(() => migrate(process.cwd()));
		yield* Console.log(
			changed.length === 0
				? "space upgrade:code: nothing to change"
				: changed.map((file) => `  rewrote ${file}`).join("\n"),
		);
		if (byHand.length > 0)
			yield* Console.log(
				["space upgrade:code: left for you to rewrite", ...byHand.map((at) => `  ${at}`)].join(
					"\n",
				),
			);
	}),
).pipe(Command.withDescription("Rewrite imports for what spacefn moved, like spacefn/datastar"));

const docsCommand = Command.make(
	"docs",
	{
		port: Flag.Int("port").pipe(
			Flag.withAlias("p"),
			Flag.withDescription("Port for the docs server"),
			Flag.withDefault(4321),
		),
	},
	({ port }) =>
		Effect.gen(function* () {
			const root = process.cwd();
			const docs = yield* Effect.promise(() => loadDocs(root));
			if (!docs)
				return yield* exitWith(
					`space docs: the docs come with spacefn-docs; add it: ${installDocs(root)}`,
				);
			const mismatch = docsMismatch(docs);
			if (mismatch) yield* Console.error(`space docs: ${mismatch}`);
			yield* Effect.acquireRelease(
				Effect.tryPromise({
					try: () => docs.serve({ root, port }),
					catch: (error) =>
						new Error(`can't serve the docs on port ${port}: ${describeFailure(error)}`),
				}),
				(server) => Effect.promise(() => server.close()),
			).pipe(
				Effect.tap((server) =>
					Console.log(
						`space docs: ${server.url} (your docs/ and spacefn's; pages reload as you edit)`,
					),
				),
				Effect.andThen(Effect.never),
				Effect.scoped,
			);
		}).pipe(Effect.catch(report)),
).pipe(Command.withDescription("Read your docs/ and spacefn's docs in the browser"));

const cleanCommand = Command.make("clean", {}, () =>
	Effect.gen(function* () {
		const removed = yield* Effect.promise(() => clean(process.cwd()));
		yield* Console.log(
			removed.length === 0
				? "space clean: nothing to remove"
				: `space clean: removed ${removed.join(", ")}`,
		);
		yield* Console.log(`  kept ${KEPT.map((entry) => `.space/${entry}`).join(", ")} (local data)`);
	}),
).pipe(Command.withDescription("Delete generated files and builds in .space/"));

const builtins = [
	newCommand,
	devCommand,
	buildCommand,
	serveCommand,
	workCommand,
	deployCommand,
	destroyCommand,
	genCommand,
	migrateCommand,
	migrateStatusCommand,
	migrateFreshCommand,
	dbSeedCommand,
	checkCommand,
	routeListCommand,
	featureActivateCommand,
	featureDeactivateCommand,
	downCommand,
	upCommand,
	jobsFailedCommand,
	jobsRetryCommand,
	jobsForgetCommand,
	scheduleRunCommand,
	replCommand,
	langAddCommand,
	langSetCommand,
	keyGenerateCommand,
	upgradeCommand,
	upgradeCodeCommand,
	docsCommand,
	cleanCommand,
	...generators.map(makeCommand),
];

/** Built-in verbs win over the app's commands of the same name; `space list` flags those. */
export const BUILTIN_VERBS: ReadonlySet<string> = new Set([
	...builtins.map((command) => command.name),
	"list",
]);

Effect.gen(function* () {
	const root = process.cwd();
	const all = yield* Effect.promise(() => consoleFiles(root));
	const files = all.filter((file) => !BUILTIN_VERBS.has(file.name));
	const hidden = all.filter((file) => BUILTIN_VERBS.has(file.name));
	const listCommand = Command.make("list", {}, () =>
		Console.log(formatList(builtins, files, hidden)),
	).pipe(Command.withDescription("List space's verbs, then the app's commands in console/"));
	// A console command that fails to load is reported; the CLI's own errors print their help.
	const own = yield* consoleCommands(root, files, process.argv[2]).pipe(
		Effect.catch((error) => Effect.as(report(error), undefined)),
	);
	if (own === undefined) return;
	yield* Command.make("space").pipe(
		Command.withDescription("spacefn: folder-convention apps on Effect"),
		Command.withSubcommands([...builtins, listCommand, ...own]),
		Command.run({ version: spacefnVersion() }),
	);
}).pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
