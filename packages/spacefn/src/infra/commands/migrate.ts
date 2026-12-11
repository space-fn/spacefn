// `space migrate`, `migrate:status`, `migrate:fresh` and `db:seed`: the CLI's
// side of the libSQL databases. D1 and Durable Object SQLite migrate when the app starts.
import { Console, Effect, Option } from "effect";
import { Command, Flag, Prompt } from "effect/cli";
import { loadPlan, type AppPlan, type PlannedDb } from "spacefn/internal/codegen";
import { SpaceError } from "spacefn/internal/runtime";

import {
	connectFor,
	dbFresh,
	dbMigrate,
	dbPretend,
	dbSeed,
	type SeedVar,
	dbStatus,
	dbTarget,
	formatReport,
	isUnhealthy,
	type Connect,
	type DbReport,
} from "../db.ts";
import { loadInfra } from "../load-infra.ts";
import {
	dbFlag,
	dbStageFlag,
	describeFailure,
	exitWith,
	fail,
	loadStageEnv,
	yesFlag,
} from "./kit.ts";

type Run = (
	dbs: readonly PlannedDb[],
	connect: Connect,
	root: string,
	/** Each database's App folder in `.space/`. */
	outs: ReadonlyMap<string, string>,
	/** Each database's App's env variables, for its seed. */
	vars: ReadonlyMap<string, readonly SeedVar[]>,
) => Effect.Effect<readonly DbReport[], unknown>;

/** The databases a verb works on: each once, with the Platform of the first App that uses it. */
const selectDbs = (root: string, name: Option.Option<string>) =>
	Effect.gen(function* () {
		const plans = yield* loadPlan(root, "dev", yield* loadInfra(root));
		const used = new Map<
			string,
			{
				db: PlannedDb;
				platform: AppPlan["platform"];
				out: AppPlan["out"];
				vars: readonly SeedVar[];
			}
		>();
		for (const plan of plans) {
			const vars = plan.resources.filter((resource) => resource.info.kind === "env");
			for (const db of plan.db)
				if (!used.has(db.name))
					used.set(db.name, { db, platform: plan.platform, out: plan.out, vars });
		}
		const all = [...used.values()];
		return Option.match(name, {
			// A `manual` database has no one URL to migrate; --db names one for DB_<NAME>_URL.
			onNone: () => all.filter(({ db }) => db.open !== "manual"),
			onSome: (n) => all.filter(({ db }) => db.name === n),
		});
	});

interface Target {
	readonly name: Option.Option<string>;
	readonly stage: Option.Option<string>;
}

/** Each database with where its connection goes: `main (db.example.com/shop)`. */
export const describeTargets = (
	selected: readonly { readonly db: PlannedDb; readonly platform: AppPlan["platform"] }[],
	root: string,
): string =>
	selected.map(({ db, platform }) => `${db.name} (${dbTarget(db, platform, root)})`).join(", ");

/**
 * Runs each step on the selected databases, in order, and prints what
 * happened. `confirm` is asked first, with the databases and where they are,
 * and can call it off.
 */
const dbAction = <R = never>(
	verb: string,
	{ name, stage }: Target,
	steps: readonly Run[],
	confirm?: (targets: string) => Effect.Effect<boolean, unknown, R>,
) =>
	Effect.gen(function* () {
		const root = process.cwd();
		if (Option.isSome(stage) && !/^[\w-]+$/.test(stage.value))
			return yield* exitWith(`space ${verb}: --stage takes a stage's name, e.g. prod`);
		loadStageEnv(root, stage);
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
		if (confirm && !(yield* confirm(describeTargets(selected, root)))) return;
		const connect = connectFor(selected[0]?.platform ?? "cloudflare", root);
		for (const step of steps) {
			const outs = new Map(selected.map(({ db, out }) => [db.name, out]));
			const vars = new Map(selected.map(({ db, vars }) => [db.name, vars]));
			const reports = yield* step(dbs, connect, root, outs, vars);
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

const seed: Run = (dbs, connect, root, outs, vars) =>
	dbSeed(
		dbs,
		connect,
		root,
		(db) => outs.get(db) ?? "",
		(db) => vars.get(db) ?? [],
	);

const seedFlag = Flag.Boolean("seed").pipe(
	Flag.withDescription("Then run database/<name>/seed.ts"),
	Flag.withDefault(false),
);

export const migrateCommand = Command.make(
	"migrate",
	{
		db: dbFlag,
		stage: dbStageFlag,
		pretend: Flag.Boolean("pretend").pipe(
			Flag.withDescription("Print the SQL of pending migrations instead of running it"),
			Flag.withDefault(false),
		),
		seed: seedFlag,
	},
	({ db, stage, pretend, seed: andSeed }) =>
		pretend && andSeed
			? exitWith("space migrate: --pretend runs nothing, so it can't --seed")
			: dbAction(
					"migrate",
					{ name: db, stage },
					pretend ? [dbPretend] : andSeed ? [dbMigrate, seed] : [dbMigrate],
				),
).pipe(
	Command.withDescription(
		"Apply pending migrations to libSQL databases. D1 and Durable Object databases migrate when the app starts",
	),
);

export const migrateStatusCommand = Command.make(
	"migrate:status",
	{ db: dbFlag, stage: dbStageFlag },
	({ db, stage }) => dbAction("migrate:status", { name: db, stage }, [dbStatus]),
).pipe(Command.withDescription("Compare migration files with each database's ledger"));

/**
 * Says what `verb` is about to do to `targets`, the databases and where they are, then asks,
 * unless `--yes`. Without a terminal to ask in, it stops and says to pass `--yes`.
 */
const confirmTargets = (
	verb: string,
	yes: boolean,
	say: {
		readonly doing: string;
		readonly does: string;
		readonly ask: string;
		readonly none: string;
	},
) =>
	Effect.gen(function* () {
		const nothing = `space ${verb}: ${say.none}`;
		if (yes) {
			yield* Console.log(`space ${verb}: ${say.doing}`);
			return true;
		}
		if (!process.stdin.isTTY) {
			yield* exitWith(`space ${verb}: ${say.does}; pass --yes to go on`);
			return false;
		}
		const sure = yield* Prompt.Confirm({ message: say.ask }).pipe(
			Effect.catchTag("QuitError", () => Effect.succeed(false)),
		);
		if (!sure) yield* Console.log(nothing);
		return sure;
	});

/** Says which databases are about to lose every table, and where they are, then asks unless `--yes`. */
const freshConfirm = (targets: string, yes: boolean) =>
	confirmTargets("migrate:fresh", yes, {
		doing: `dropping every table of ${targets}`,
		does: `drops every table of ${targets}`,
		ask: `Drop every table of ${targets} and migrate again?`,
		none: "nothing dropped",
	});

/** Seeding a stage's databases writes rows into what may be production: say which, and ask. */
const seedConfirm = (targets: string, yes: boolean) =>
	confirmTargets("db:seed", yes, {
		doing: `seeding ${targets}`,
		does: `seeds ${targets}`,
		ask: `Seed ${targets}?`,
		none: "nothing seeded",
	});

export const migrateFreshCommand = Command.make(
	"migrate:fresh",
	{ db: dbFlag, stage: dbStageFlag, seed: seedFlag, yes: yesFlag },
	({ db, stage, seed: andSeed, yes }) =>
		dbAction(
			"migrate:fresh",
			{ name: db, stage },
			andSeed ? [dbFresh, seed] : [dbFresh],
			(targets) => freshConfirm(targets, yes),
		),
).pipe(Command.withDescription("Drop every table, the ledger included, then migrate"));

export const dbSeedCommand = Command.make(
	"db:seed",
	{ db: dbFlag, stage: dbStageFlag, yes: yesFlag },
	({ db, stage, yes }) =>
		dbAction(
			"db:seed",
			{ name: db, stage },
			[seed],
			// Without --stage it's the local databases of .env: seed them as asked.
			Option.isSome(stage) ? (targets) => seedConfirm(targets, yes) : undefined,
		),
).pipe(
	Command.withDescription(
		"Run database/<name>/seed.ts on each migrated database. With --stage, asks first",
	),
);
