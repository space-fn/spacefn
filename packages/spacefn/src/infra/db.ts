import { existsSync } from "node:fs";
import { mkdir, readdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

import { createClient } from "@libsql/client";
import { Config, Effect, Layer, Option, Redacted, type Scope } from "effect";
import type { PlannedDb } from "spacefn/internal/codegen";
import type { PlatformName } from "spacefn/internal/runtime";
import {
	applyMigrations,
	databaseUrlKey,
	LEDGER,
	libsqlConnection,
	migrationStatus,
	postgres,
	postgresOrPglite,
	type DbConnection,
	type MigrationScript,
	type MigrationStatus,
} from "spacefn/internal/runtime";

/**
 * Opens a database for the CLI, or `undefined` when its driver is only
 * reachable inside the running app (D1 and Durable Object SQLite migrate when
 * the Worker starts).
 */
export type Connect = (
	db: PlannedDb,
) => Effect.Effect<DbConnection, unknown, Scope.Scope> | undefined;

/** Postgres from `<BINDING>_URL`. */
const connectPostgres = (db: PlannedDb) =>
	Config.Redacted(`${db.binding}_URL`).pipe(
		Effect.mapError(
			() =>
				new Error(
					`Set ${db.binding}_URL to the ${db.name} database's URL (postgres://user:password@host/db)`,
				),
		),
		Effect.flatMap((url) => postgres({ url, maxConnections: 1 })),
	);

/** Where a database on Bun keeps its local files when it has no URL. */
const localDir = (root: string) => process.env.SPACE_DATA_DIR ?? join(root, ".space", "data");

/** The file a libSQL database on Bun opens when it has no URL. */
const localFile = (root: string, db: PlannedDb) => `file:${join(localDir(root), `${db.name}.db`)}`;

/**
 * Where the CLI's connection to a database goes, to show before a command
 * that can't be undone: a file's path or `host/database`, never credentials.
 */
export const dbTarget = (
	db: PlannedDb,
	platform: PlatformName,
	root: string,
	environment: Readonly<Record<string, string | undefined>> = process.env,
): string => {
	const libsql = db.driver === "libsql";
	if (!libsql && db.driver !== "postgres") return `${db.driver}, inside the app`;
	const key = !libsql && platform === "bun" ? databaseUrlKey(db.name) : `${db.binding}_URL`;
	const url =
		environment[key] ||
		(platform !== "bun"
			? undefined
			: libsql
				? localFile(root, db)
				: `file:${join(localDir(root), db.name)} (pglite)`);
	if (!url) return `${key} is not set`;
	if (url.startsWith("file:")) return url.slice("file:".length);
	try {
		const { host, pathname } = new URL(url);
		return `${host}${pathname === "/" ? "" : pathname}`;
	} catch {
		return `${key} is not a URL`;
	}
};

/**
 * libSQL from `<BINDING>_URL` and `<BINDING>_AUTH_TOKEN`. The CLI runs on Node,
 * so it uses the full client, which also opens local `file:` databases. On
 * Bun the URL defaults to the file the app opens, `<SPACE_DATA_DIR>/<name>.db`
 * (`.space/data` unless set), in WAL mode like the app's.
 */
export const connectFor =
	(platform: PlatformName, root: string): Connect =>
	(db) => {
		if (db.driver === "postgres")
			return platform === "bun"
				? postgresOrPglite(
						db,
						Effect.promise(() => mkdir(localDir(root), { recursive: true })).pipe(
							Effect.as(join(localDir(root), db.name)),
						),
						{ maxConnections: 1 },
					)
				: connectPostgres(db);
		if (db.driver !== "libsql") return undefined;
		return Effect.gen(function* () {
			const fallback = platform === "bun" ? localFile(root, db) : undefined;
			const url = yield* Config.String(`${db.binding}_URL`).pipe(
				fallback === undefined ? (config) => config : Config.withDefault(fallback),
				Effect.mapError(
					() =>
						new Error(
							`Set ${db.binding}_URL to the ${db.name} database's URL (libsql:// or https://)`,
						),
				),
			);
			const token = yield* Config.Redacted(`${db.binding}_AUTH_TOKEN`).pipe(Config.option);
			const local = url.startsWith("file:");
			if (local)
				yield* Effect.promise(() => mkdir(dirname(url.slice("file:".length)), { recursive: true }));
			const client = yield* Effect.acquireRelease(
				Effect.sync(() =>
					createClient({
						url,
						timeout: 5_000,
						...Option.match(token, {
							onNone: () => ({}),
							onSome: (t) => ({ authToken: Redacted.value(t) }),
						}),
					}),
				),
				(c) => Effect.sync(() => c.close()),
			);
			if (local) yield* Effect.promise(() => client.execute("PRAGMA journal_mode = WAL"));
			return yield* libsqlConnection(client);
		});
	};

/** libSQL from the environment only, with no local default (the Cloudflare Platform's rules). */
export const connectFromEnv: Connect = connectFor("cloudflare", process.cwd());

export type DbReport =
	| {
			readonly db: string;
			readonly kind: "skipped";
			/** Its export in `config/db.ts`, e.g. `Main`. */
			readonly exportName: string;
			readonly driver: string;
			readonly migrateOn: "startup" | "call";
	  }
	| { readonly db: string; readonly kind: "status"; readonly status: MigrationStatus }
	| {
			readonly db: string;
			readonly kind: "applied";
			readonly ids: readonly string[];
	  }
	| { readonly db: string; readonly kind: "pretend"; readonly pending: readonly MigrationScript[] }
	| { readonly db: string; readonly kind: "seeded"; readonly file: string | undefined }
	| {
			readonly db: string;
			readonly kind: "fresh";
			readonly dropped: readonly string[];
			readonly ids: readonly string[];
	  };

const each = <A>(
	dbs: readonly PlannedDb[],
	connect: Connect,
	run: (connection: DbConnection, db: PlannedDb) => Effect.Effect<A, unknown>,
	report: (db: PlannedDb, result: A) => DbReport,
) =>
	Effect.forEach(dbs, (db) => {
		const open = connect(db);
		if (!open)
			return Effect.succeed<DbReport>({
				db: db.name,
				kind: "skipped",
				exportName: db.exportName,
				driver: db.driver,
				migrateOn: db.migrateOn,
			});
		return Effect.scoped(
			open.pipe(
				Effect.flatMap((connection) => run(connection, db)),
				Effect.map((result) => report(db, result)),
			),
		);
	});

export const dbStatus = (dbs: readonly PlannedDb[], connect: Connect) =>
	each(
		dbs,
		connect,
		(connection, db) => migrationStatus(connection, db.migrations),
		(db, status): DbReport => ({ db: db.name, kind: "status", status }),
	);

export const dbMigrate = (dbs: readonly PlannedDb[], connect: Connect) =>
	each(
		dbs,
		connect,
		(connection, db) => applyMigrations(connection, db.migrations),
		(db, ids): DbReport => ({ db: db.name, kind: "applied", ids }),
	);

/** The SQL each pending migration would run, without running it. */
export const dbPretend = (dbs: readonly PlannedDb[], connect: Connect) =>
	each(
		dbs,
		connect,
		(connection, db) => migrationStatus(connection, db.migrations),
		(db, status): DbReport => {
			const pending = new Set(
				status.migrations.filter((m) => m.state === "pending").map((m) => m.id),
			);
			return {
				db: db.name,
				kind: "pretend",
				pending: db.migrations.filter((m) => pending.has(m.id)),
			};
		},
	);

/** Drops the tables of the connection's schema; CASCADE takes foreign keys with them. */
const dropPostgres = (connection: DbConnection) =>
	Effect.gen(function* () {
		const rows = yield* connection.sql.unsafe<{ readonly name: string }>(
			"SELECT tablename AS name FROM pg_tables WHERE schemaname = current_schema() ORDER BY tablename",
		);
		const dropped = rows.map((row) => row.name);
		yield* connection.atomic(
			dropped.map((name) => ({
				sql: `DROP TABLE IF EXISTS "${name.replaceAll('"', '""')}" CASCADE`,
			})),
		);
		return dropped;
	});

/** Drops every table SQLite's `sqlite_master` lists. */
const dropSqlite = (connection: DbConnection) =>
	Effect.gen(function* () {
		const rows = yield* connection.sql.unsafe<{ readonly name: string }>(
			"SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
		);
		const dropped = rows.map((row) => row.name);
		// Off, so the tables drop in any order: a foreign key would refuse some orders.
		yield* connection.sql.unsafe("PRAGMA foreign_keys = OFF");
		yield* connection.atomic(
			dropped.map((name) => ({ sql: `DROP TABLE "${name.replaceAll('"', '""')}"` })),
		);
		yield* connection.sql.unsafe("PRAGMA foreign_keys = ON");
		return dropped;
	});

/**
 * Drops every table, the migration ledger included, then applies every
 * migration. On Postgres, only the tables of the connection's schema.
 */
export const dbFresh = (dbs: readonly PlannedDb[], connect: Connect) =>
	each(
		dbs,
		connect,
		(connection, db) =>
			Effect.gen(function* () {
				const dropped = yield* (connection.dialect === "postgres" ? dropPostgres : dropSqlite)(
					connection,
				);
				const ids = yield* applyMigrations(connection, db.migrations);
				return { dropped, ids };
			}),
		(db, { dropped, ids }): DbReport => ({ db: db.name, kind: "fresh", dropped, ids }),
	);

/** `database/<name>/seed.ts`, relative to the project. */
export const seedFile = (db: string): string => `database/${db}/seed.ts`;

const importDefault = (file: string) =>
	Effect.promise(
		() => import(pathToFileURL(file).href) as Promise<{ readonly default?: unknown }>,
	).pipe(Effect.map((module) => module.default));

/** An env variable a seed may read: where `infra/` exports it. */
export interface SeedVar {
	readonly file: string;
	readonly exportName: string;
}

/**
 * Runs each database's `database/<name>/seed.ts`: its default export is an Effect
 * that needs the database (through its Models or queries) and may read the App's
 * env variables. It runs in one transaction where the database has them (not D1),
 * so a seed that fails leaves nothing behind. Migrate first. `out` is the
 * `.space/` folder of an App that uses the database: `""` in a Stack of one App;
 * `vars` are that App's env variables.
 */
export const dbSeed = (
	dbs: readonly PlannedDb[],
	connect: Connect,
	root: string,
	out: (db: string) => string = () => "",
	vars: (db: string) => readonly SeedVar[] = () => [],
) =>
	each(
		dbs,
		connect,
		(connection, db) =>
			Effect.gen(function* () {
				const file = seedFile(db.name);
				if (!existsSync(join(root, file))) return undefined;
				const seed = yield* importDefault(join(root, file));
				if (!Effect.isEffect(seed))
					return yield* Effect.fail(
						new Error(
							`${file} must export default an Effect, e.g. Effect.gen(function* () { ... })`,
						),
					);
				// The class the app's Models name, so the seed runs on the same service.
				const Db = (yield* importDefault(
					join(root, ".space", out(db.name), "db", `${db.name}.ts`),
				)) as {
					readonly layer: (
						connect: Effect.Effect<DbConnection>,
						options: { readonly migrate: boolean },
					) => Layer.Layer<never, unknown>;
					readonly transaction: <A, E>(effect: Effect.Effect<A, E>) => Effect.Effect<A, unknown>;
				};
				const env = yield* Effect.forEach(vars(db.name), ({ file, exportName }) =>
					Effect.promise(
						() =>
							import(pathToFileURL(join(root, file)).href) as Promise<
								Record<string, { readonly layer: Layer.Layer<never, unknown> }>
							>,
					).pipe(Effect.map((module) => module[exportName]!.layer)),
				);
				const run = seed as Effect.Effect<unknown, unknown>;
				yield* (connection.transaction ? Db.transaction(run) : run).pipe(
					Effect.provide(env.reduce((all, layer) => Layer.merge(all, layer), Layer.empty)),
					Effect.provide(Db.layer(Effect.succeed(connection), { migrate: false })),
				);
				return file;
			}),
		(db, file): DbReport => ({ db: db.name, kind: "seeded", file }),
	);

/** Whether a status needs attention: an edited migration, or a ledger row with no file. */
export const isUnhealthy = (report: DbReport): boolean =>
	report.kind === "status" &&
	(report.status.unknown.length > 0 || report.status.migrations.some((m) => m.state === "changed"));

export const formatReport = (report: DbReport): string => {
	switch (report.kind) {
		case "skipped":
			return `${report.db} (${report.driver}): the CLI can't reach it; it migrates ${
				report.migrateOn === "startup"
					? "when the app starts"
					: `when the app calls ${report.exportName}.migrate()`
			}`;
		case "applied":
			if (report.ids.length === 0) return `${report.db}: up to date`;
			return [`${report.db}:`, ...report.ids.map((id) => `  applied ${id}`)].join("\n");
		case "pretend":
			if (report.pending.length === 0) return `${report.db}: up to date`;
			return [`${report.db}:`, ...report.pending.flatMap((m) => [`-- ${m.id}`, m.sql.trim()])].join(
				"\n",
			);
		case "fresh":
			return [
				`${report.db}:`,
				`  dropped ${report.dropped.length === 0 ? "nothing" : report.dropped.join(", ")}`,
				...report.ids.map((id) => `  applied ${id}`),
			].join("\n");
		case "seeded":
			return report.file
				? `${report.db}: ran ${report.file}`
				: `${report.db}: no ${seedFile(report.db)}`;
		case "status": {
			const lines = report.status.migrations.map(
				(m) =>
					`  ${m.state.padEnd(8)} ${m.id}${m.state === "changed" ? "  (edited after it was applied)" : ""}`,
			);
			for (const id of report.status.unknown)
				lines.push(`  ${"unknown".padEnd(8)} ${id}  (in the ledger, but no migration file)`);
			return [`${report.db}:`, ...(lines.length ? lines : ["  no migrations"])].join("\n");
		}
	}
};

/** Where `space dev` keeps a Cloudflare App's local data: D1 and DO SQLite are `.sqlite` files under it. */
export const LOCAL_DATA = join(".alchemy", "local");

const sqliteFiles = async (dir: string): Promise<string[]> => {
	if (!existsSync(dir)) return [];
	const entries = await readdir(dir, { recursive: true, withFileTypes: true });
	return entries
		.filter((entry) => entry.isFile() && entry.name.endsWith(".sqlite"))
		.map((entry) => join(entry.parentPath, entry.name));
};

/** The migration ids a SQLite file's ledger lists, or none when it has no ledger. */
const ledgerIds = (file: string): readonly string[] => {
	let db: DatabaseSync | undefined;
	try {
		db = new DatabaseSync(file, { readOnly: true });
		return db
			.prepare(`SELECT id FROM ${LEDGER}`)
			.all()
			.map((row) => String(row.id));
	} catch {
		return [];
	} finally {
		db?.close();
	}
};

/**
 * The local SQLite file of a D1 or DO SQLite database: the one under
 * `.alchemy/local` whose migration ledger lists only that database's
 * migrations, the most recently written when several do (one per Durable
 * Object). The files are named by hashes, so the ledger is what tells them apart.
 */
export const localSqliteFile = async (
	root: string,
	db: { readonly migrations: readonly { readonly id: string }[] },
): Promise<{ readonly file: string; readonly of: number } | undefined> => {
	const ids = new Set(db.migrations.map((migration) => migration.id));
	const matches: { file: string; at: number }[] = [];
	for (const file of await sqliteFiles(join(root, LOCAL_DATA))) {
		const applied = ledgerIds(file);
		if (applied.length > 0 && applied.every((id) => ids.has(id)))
			matches.push({ file, at: (await stat(file)).mtimeMs });
	}
	const newest = matches.sort((a, b) => b.at - a.at)[0];
	return newest && { file: newest.file, of: matches.length };
};
