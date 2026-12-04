// `space migrate`, `migrate:status`, `migrate:fresh` and `db:seed`: the CLI's
// side of the libSQL databases. D1 and Durable Object SQLite migrate when the app starts.
import { Console, Effect, Option } from "effect";
import { Command, Flag, Prompt } from "effect/cli";
import { SpaceError } from "spacefn";
import { loadPlan, type AppPlan, type PlannedDb } from "spacefn/internal/codegen";

import {
	connectFor,
	dbFresh,
	dbMigrate,
	dbPretend,
	dbSeed,
	dbStatus,
	formatReport,
	isUnhealthy,
	type Connect,
	type DbReport,
} from "../db.ts";
import { loadInfra } from "../load-infra.ts";
import { dbFlag, describeFailure, exitWith, fail, loadDotEnv, yesFlag } from "./kit.ts";

type Run = (
	dbs: readonly PlannedDb[],
	connect: Connect,
	root: string,
) => Effect.Effect<readonly DbReport[], unknown>;

/** The databases a verb works on: each once, with the Platform of the first App that uses it. */
const selectDbs = (root: string, name: Option.Option<string>) =>
	Effect.gen(function* () {
		const plans = yield* loadPlan(root, "dev", yield* loadInfra(root));
		const used = new Map<string, { db: PlannedDb; platform: AppPlan["platform"] }>();
		for (const plan of plans)
			for (const db of plan.db)
				if (!used.has(db.name)) used.set(db.name, { db, platform: plan.platform });
		const all = [...used.values()];
		return Option.match(name, {
			// A `manual` database has no one URL to migrate; --db names one for DB_<NAME>_URL.
			onNone: () => all.filter(({ db }) => db.open !== "manual"),
			onSome: (n) => all.filter(({ db }) => db.name === n),
		});
	});

/** Runs each step on the selected databases, in order, and prints what happened. */
const dbAction = (verb: string, name: Option.Option<string>, steps: readonly Run[]) =>
	Effect.gen(function* () {
		const root = process.cwd();
		loadDotEnv(root);
		const selected = yield* selectDbs(root, name);
		const dbs = selected.map(({ db }) => db);
		if (dbs.length === 0)
			return yield* exitWith(
				Option.match(name, {
					onNone: () =>
						"No databases: declare one with Database.make in infra/db.ts and list it in uses",
					onSome: (n) => `No App uses a database named ${n}`,
				}),
			);
		const connect = connectFor(selected[0]?.platform ?? "cloudflare", root);
		for (const step of steps) {
			const reports = yield* step(dbs, connect, root);
			yield* Console.log(reports.map(formatReport).join("\n"));
			if (reports.some(isUnhealthy)) process.exitCode = 1;
		}
	}).pipe(
		Effect.catch((error) =>
			error instanceof SpaceError
				? fail(error)
				: exitWith(`space ${verb}: ${describeFailure(error)}`),
		),
	);

const seed: Run = (dbs, connect, root) => dbSeed(dbs, connect, root);

const seedFlag = Flag.Boolean("seed").pipe(
	Flag.withDescription("Then run database/<name>/seed.ts"),
	Flag.withDefault(false),
);

export const migrateCommand = Command.make(
	"migrate",
	{
		db: dbFlag,
		pretend: Flag.Boolean("pretend").pipe(
			Flag.withDescription("Print the SQL of pending migrations instead of running it"),
			Flag.withDefault(false),
		),
		seed: seedFlag,
	},
	({ db, pretend, seed: andSeed }) =>
		pretend && andSeed
			? exitWith("space migrate: --pretend runs nothing, so it can't --seed")
			: dbAction("migrate", db, pretend ? [dbPretend] : andSeed ? [dbMigrate, seed] : [dbMigrate]),
).pipe(
	Command.withDescription(
		"Apply pending migrations to libSQL databases. D1 and Durable Object databases migrate when the app starts",
	),
);

export const migrateStatusCommand = Command.make("migrate:status", { db: dbFlag }, ({ db }) =>
	dbAction("migrate:status", db, [dbStatus]),
).pipe(Command.withDescription("Compare migration files with each database's ledger"));

export const migrateFreshCommand = Command.make(
	"migrate:fresh",
	{ db: dbFlag, seed: seedFlag, yes: yesFlag },
	({ db, seed: andSeed, yes }) =>
		Effect.gen(function* () {
			if (!yes) {
				if (!process.stdin.isTTY)
					return yield* exitWith("space migrate:fresh: drops every table; pass --yes to go on");
				const sure = yield* Prompt.Confirm({
					message: `Drop every table of ${Option.getOrElse(db, () => "each database")} and migrate again?`,
				});
				if (!sure) return yield* Console.log("space migrate:fresh: nothing dropped");
			}
			yield* dbAction("migrate:fresh", db, andSeed ? [dbFresh, seed] : [dbFresh]);
		}).pipe(
			Effect.catchTag("QuitError", () => Console.log("space migrate:fresh: nothing dropped")),
		),
).pipe(Command.withDescription("Drop every table, the ledger included, then migrate"));

export const dbSeedCommand = Command.make("db:seed", { db: dbFlag }, ({ db }) =>
	dbAction("db:seed", db, [seed]),
).pipe(Command.withDescription("Run database/<name>/seed.ts on each migrated database"));
