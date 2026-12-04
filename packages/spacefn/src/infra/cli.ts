#!/usr/bin/env node
import { existsSync } from "node:fs";
import { join } from "node:path";

import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Console, Effect, Fiber, Option, Result, Stream } from "effect";
import { Command, Flag } from "effect/cli";
import { formatSpaceError, SpaceError } from "spacefn";
import {
	gen,
	genPlan,
	loadPlan,
	watchGen,
	type AppConfig,
	type AppPlan,
	type PlannedDb,
	type StackConfig,
	type WriteResult,
} from "spacefn/internal/codegen";

import { checkDevPort, runAlchemy } from "./alchemy.ts";
import { build } from "./build.ts";
import { clean, KEPT } from "./clean.ts";
import {
	connectFor,
	dbMigrate,
	dbPretend,
	dbSeed,
	dbStatus,
	formatReport,
	isUnhealthy,
	type Connect,
	type DbReport,
} from "./db.ts";
import { devNode } from "./dev.ts";
import { docsMismatch, installDocs, loadDocs, spacefnVersion } from "./docs.ts";
import { doctor, formatChecks } from "./doctor.ts";
import { INFRA_FILE, loadInfra, pickApp } from "./load-infra.ts";
import { makeAuth } from "./make-auth.ts";
import { migrate } from "./migrate.ts";
import { upgrade } from "./upgrade.ts";

const summary = (result: WriteResult) => {
	const changes = [
		...result.written.map((file) => `  wrote   .space/${file}`),
		...result.removed.map((file) => `  removed .space/${file}`),
	];
	return changes.length === 0 ? "space gen: up to date" : ["space gen:", ...changes].join("\n");
};

const fail = (error: SpaceError) =>
	Console.error(formatSpaceError(error)).pipe(
		Effect.andThen(
			Effect.sync(() => {
				process.exitCode = 1;
			}),
		),
	);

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

const exitWith = (message: string) =>
	Console.error(message).pipe(
		Effect.andThen(
			Effect.sync(() => {
				process.exitCode = 1;
			}),
		),
	);

const describeFailure = (error: unknown): string =>
	error instanceof Error ? error.message : String(error);

const appFlag = Flag.String("app").pipe(
	Flag.withDescription(`Which App of the Stack in ${INFRA_FILE}. Default: the only one`),
	Flag.optional,
);

const dbFlag = Flag.String("db").pipe(
	Flag.withDescription("Only this database (a folder name in database/)"),
	Flag.optional,
);

const pretendFlag = Flag.Boolean("pretend").pipe(
	Flag.withDescription("Print the SQL of pending migrations instead of running it"),
	Flag.withDefault(false),
);

/** Runs a db command on the selected databases and prints what happened. */
const dbAction = (
	name: Option.Option<string>,
	run: (
		dbs: readonly PlannedDb[],
		connect: Connect,
		root: string,
	) => Effect.Effect<readonly DbReport[], unknown>,
) =>
	Effect.gen(function* () {
		const root = process.cwd();
		loadDotEnv(root);
		const plans = yield* loadPlan(root, "dev", yield* loadInfra(root));
		// Each database once, with the Platform of the first App that uses it.
		const used = new Map<string, { db: PlannedDb; platform: AppPlan["platform"] }>();
		for (const plan of plans)
			for (const db of plan.db)
				if (!used.has(db.name)) used.set(db.name, { db, platform: plan.platform });
		const all = [...used.values()];
		const selected = Option.match(name, {
			// A `manual` database has no one URL to migrate; --db names one for DB_<NAME>_URL.
			onNone: () => all.filter(({ db }) => db.open !== "manual"),
			onSome: (n) => all.filter(({ db }) => db.name === n),
		});
		const dbs = selected.map(({ db }) => db);
		if (dbs.length === 0)
			return yield* exitWith(
				Option.match(name, {
					onNone: () =>
						"No databases: declare one with Database.make in infra/db.ts and list it in uses",
					onSome: (n) => `No App uses a database named ${n}`,
				}),
			);
		const platform = selected[0]?.platform ?? "cloudflare";
		const reports = yield* run(dbs, connectFor(platform, root), root);
		yield* Console.log(reports.map(formatReport).join("\n"));
		if (reports.some(isUnhealthy)) process.exitCode = 1;
	}).pipe(
		Effect.catch((error) =>
			error instanceof SpaceError ? fail(error) : exitWith(`space db: ${describeFailure(error)}`),
		),
	);

const dbCommand = Command.make("db").pipe(
	Command.withDescription(
		"Migrate libSQL databases. D1 and Durable Object databases migrate when the app starts",
	),
	Command.withSubcommands([
		Command.make("status", { db: dbFlag }, ({ db }) =>
			dbAction(db, (dbs, connect) => dbStatus(dbs, connect)),
		).pipe(Command.withDescription("Compare migration files with each database's ledger")),
		Command.make("migrate", { db: dbFlag, pretend: pretendFlag }, ({ db, pretend }) =>
			dbAction(db, (dbs, connect) => (pretend ? dbPretend : dbMigrate)(dbs, connect)),
		).pipe(Command.withDescription("Apply pending migrations")),
		Command.make("seed", { db: dbFlag }, ({ db }) =>
			dbAction(db, (dbs, connect, root) => dbSeed(dbs, connect, root)),
		).pipe(Command.withDescription("Run database/<name>/seed.ts on each migrated database")),
	]),
);

/** Loads `<root>/.env` into the environment, as Vite and Alchemy do for the app. */
const loadDotEnv = (root: string) => {
	const file = join(root, ".env");
	if (existsSync(file)) process.loadEnvFile(file);
};

/** Ends with the exit code of a tool the CLI ran. */
const exitCode = (code: number) =>
	Effect.sync(() => {
		if (code !== 0) process.exitCode = code;
	});

const stageFlag = Flag.String("stage").pipe(
	Flag.withDescription("Deployment stage, e.g. prod or staging. Default: prod (dev: yours)"),
	Flag.optional,
);
const yesFlag = Flag.Boolean("yes").pipe(
	Flag.withAlias("y"),
	Flag.withDescription("Don't ask for approval (for CI)"),
	Flag.withDefault(false),
);

/** `gen`, printed, failing the command readably. Gives the Stack and its Apps' plans. */
const generate = (root: string, mode: "dev" | "prod") =>
	Effect.gen(function* () {
		const stack = yield* loadInfra(root);
		const { plans, result } = yield* genPlan(root, mode, stack);
		if (result.written.length + result.removed.length > 0) yield* Console.log(summary(result));
		return { stack, plans };
	});

/**
 * The App `space dev` serves on its own, with Vite: one on Node. Undefined
 * when Alchemy runs the Stack, as it does when every App is on Cloudflare.
 */
const devApp = (stack: StackConfig, name: Option.Option<string>) =>
	Option.isSome(name) || stack.apps.some((app) => app.platform === "node")
		? Effect.map(pickApp(stack, Option.getOrUndefined(name)), (app): AppConfig | undefined =>
				app.platform === "node" ? app : undefined,
			)
		: Effect.succeed(undefined);

/** Ends a command on its error: a SpaceError formatted, anything else by its message. */
const report = (error: unknown) =>
	error instanceof SpaceError ? fail(error) : exitWith(`space: ${describeFailure(error)}`);

const devCommand = Command.make(
	"dev",
	{
		port: Flag.Int("port").pipe(
			Flag.withAlias("p"),
			Flag.withDescription(
				"Port for the dev server, which must be free. Default: 1337 on Cloudflare, Vite's on Node",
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
			const code = yield* app
				? devNode(root, app, asked)
				: runAlchemy(root, "dev", { stage: Option.getOrUndefined(stage), port: asked });
			yield* Fiber.interrupt(watcher);
			yield* exitCode(code);
		}).pipe(Effect.catch(report)),
).pipe(
	Command.withDescription(
		"Run the app locally: the Stack in workerd via Alchemy on Cloudflare, one App in Vite on Node",
	),
);

const buildCommand = Command.make("build", { app: appFlag }, ({ app: name }) =>
	Effect.gen(function* () {
		const root = process.cwd();
		const app = yield* pickApp(yield* loadInfra(root), Option.getOrUndefined(name));
		// Alchemy builds the Worker with Cloudflare's Vite plugin, which only it adds.
		if (app.platform === "cloudflare")
			return yield* Console.log("space build: the Worker is built and uploaded by space deploy");
		yield* build(root, app);
		yield* Console.log("space build: wrote dist/ (run it with bun dist/server/index.js)");
	}).pipe(Effect.catch(report)),
).pipe(Command.withDescription("vite build with configs/vite.ts, into dist/ (one App on Node)"));

const deployCommand = Command.make("deploy", { stage: stageFlag, yes: yesFlag }, ({ stage, yes }) =>
	Effect.gen(function* () {
		const root = process.cwd();
		// The Stack reads .space/[<app>/]infra.json; the build happens in it (Vite, or the Dockerfile).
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

const doctorCommand = Command.make("doctor", {}, () =>
	Effect.gen(function* () {
		const checks = yield* Effect.promise(() => doctor(process.cwd()));
		yield* Console.log(formatChecks(checks));
		if (checks.some((check) => check.level === "fail")) process.exitCode = 1;
	}),
).pipe(Command.withDescription("Check what dev and deploy need"));

const upgradeCommand = Command.make("upgrade", {}, () =>
	upgrade(process.cwd()).pipe(Effect.catch(report)),
).pipe(
	Command.withDescription(
		"Update spacefn, its docs and Alchemy, and what they need newer, then .space/",
	),
);

const migrateCommand = Command.make("migrate", {}, () =>
	Effect.gen(function* () {
		const changed = yield* Effect.promise(() => migrate(process.cwd()));
		yield* Console.log(
			changed.length === 0
				? "space migrate: nothing to change"
				: changed.map((file) => `  rewrote ${file}`).join("\n"),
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

// A minimal hook for phase 5's scaffold; phase 7 folds it into the make:* verbs.
const makeAuthCommand = Command.make("make:auth", { db: dbFlag }, ({ db }) =>
	Effect.gen(function* () {
		const result = yield* Effect.tryPromise({
			try: () => makeAuth(process.cwd(), { db: Option.getOrUndefined(db) }),
			catch: (cause) => cause,
		});
		yield* Console.log(
			[
				`space make:auth: users in database/${result.db}`,
				...result.written.map((file) => `  wrote   ${file}`),
				...result.skipped.map((file) => `  kept    ${file} (already there)`),
				"",
				result.nextSteps,
			].join("\n"),
		);
	}).pipe(Effect.catch(report)),
).pipe(
	Command.withDescription(
		"Write a users module: sign-up, sign-in, password reset and email verification",
	),
);

Command.make("space").pipe(
	Command.withDescription("spacefn: folder-convention apps on Effect"),
	Command.withSubcommands([
		devCommand,
		buildCommand,
		deployCommand,
		destroyCommand,
		genCommand,
		dbCommand,
		doctorCommand,
		upgradeCommand,
		migrateCommand,
		docsCommand,
		cleanCommand,
		makeAuthCommand,
	]),
	Command.run({ version: spacefnVersion() }),
	Effect.provide(NodeServices.layer),
	NodeRuntime.runMain,
);
