import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import { createClient } from "@libsql/client";
import { ConfigProvider, Effect } from "effect";
import type { PlannedDb } from "spacefn/internal/codegen";

import {
	connectFromEnv,
	dbFresh,
	dbMigrate,
	dbPretend,
	dbSeed,
	dbStatus,
	dbTarget,
	formatReport,
	isUnhealthy,
} from "../../src/infra/db.ts";

let dir: string;
beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "space-db-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const main: PlannedDb = {
	name: "main",
	driver: "libsql",
	migrateOn: "startup",
	open: "startup",
	binding: "DB_MAIN",
	file: "config/db.ts",
	exportName: "Main",
	migrations: [
		{ id: "0001_todos", sql: "CREATE TABLE todos (id INTEGER PRIMARY KEY);" },
		{ id: "0002_tags", sql: "CREATE TABLE tags (id INTEGER PRIMARY KEY);" },
	],
	snapshot: { dialect: "sqlite", tables: {} },
	queries: [],
};
const edge: PlannedDb = { ...main, name: "edge", driver: "d1", binding: "DB_EDGE" };

const env = () =>
	ConfigProvider.layer(ConfigProvider.fromUnknown({ DB_MAIN_URL: `file:${join(dir, "main.db")}` }));

describe("dbTarget", () => {
	const pg: PlannedDb = { ...main, name: "shop", driver: "postgres", binding: "DB_SHOP" };

	it("names the host and database, never the credentials", () => {
		const target = dbTarget(pg, "bun", "/app", {
			DATABASE_URL_SHOP: "postgres://admin:hunter2@db.example.com:5432/shop?sslmode=require",
		});
		expect(target).toBe("db.example.com:5432/shop");
		expect(
			dbTarget(main, "cloudflare", "/app", { DB_MAIN_URL: "libsql://shop-acme.turso.io" }),
		).toBe("shop-acme.turso.io");
	});

	it("names the file a libSQL database on Bun opens", () => {
		expect(dbTarget(main, "bun", "/app", { DB_MAIN_URL: "file:/srv/main.db" })).toBe(
			"/srv/main.db",
		);
		expect(dbTarget(main, "bun", "/app", {})).toMatch(/main\.db$/);
	});

	it("names the pglite folder of a Postgres database on Bun without a URL", () => {
		expect(dbTarget(pg, "bun", "/app", {})).toBe("/app/.space/data/shop (pglite)");
	});

	it("says what is missing, and which databases the CLI can't reach", () => {
		expect(dbTarget(main, "cloudflare", "/app", {})).toBe("DB_MAIN_URL is not set");
		expect(dbTarget(pg, "bun", "/app", { DATABASE_URL_SHOP: "not a url" })).toBe(
			"DATABASE_URL_SHOP is not a URL",
		);
		expect(dbTarget(edge, "cloudflare", "/app", {})).toBe("d1, inside the app");
	});
});

describe("space migrate", () => {
	it.effect("migrates a libSQL database and reports its status", () =>
		Effect.gen(function* () {
			const migrated = yield* dbMigrate([main, edge], connectFromEnv);
			expect(migrated.map(formatReport)).toEqual([
				"main:\n  applied 0001_todos\n  applied 0002_tags",
				"edge (d1): the CLI can't reach it; it migrates when the app starts",
			]);
			expect((yield* dbMigrate([main], connectFromEnv)).map(formatReport)).toEqual([
				"main: up to date",
			]);

			const [status] = yield* dbStatus([main], connectFromEnv);
			expect(formatReport(status!)).toBe("main:\n  applied  0001_todos\n  applied  0002_tags");
			expect(isUnhealthy(status!)).toBe(false);
		}).pipe(Effect.provide(env())),
	);

	it.effect("flags edited migrations and ledger rows without a file", () =>
		Effect.gen(function* () {
			yield* dbMigrate([main], connectFromEnv);
			const edited: PlannedDb = {
				...main,
				migrations: [{ id: "0001_todos", sql: "CREATE TABLE todos (id INTEGER);" }],
			};
			const [status] = yield* dbStatus([edited], connectFromEnv);
			expect(formatReport(status!)).toBe(
				[
					"main:",
					"  changed  0001_todos  (edited after it was applied)",
					"  unknown  0002_tags  (in the ledger, but no migration file)",
				].join("\n"),
			);
			expect(isUnhealthy(status!)).toBe(true);
		}).pipe(Effect.provide(env())),
	);

	it.effect("needs <BINDING>_URL for a libSQL database", () =>
		Effect.gen(function* () {
			const error = yield* Effect.flip(dbStatus([main], connectFromEnv));
			expect(String(error)).toContain("Set DB_MAIN_URL to the main database's URL");
		}).pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({})))),
	);

	it.effect("prints the SQL of pending migrations without running them", () =>
		Effect.gen(function* () {
			yield* dbMigrate([{ ...main, migrations: main.migrations.slice(0, 1) }], connectFromEnv);
			const [pretend] = yield* dbPretend([main], connectFromEnv);
			expect(formatReport(pretend!)).toBe(
				"main:\n-- 0002_tags\nCREATE TABLE tags (id INTEGER PRIMARY KEY);",
			);
			const [status] = yield* dbStatus([main], connectFromEnv);
			expect(formatReport(status!)).toContain("pending  0002_tags");
		}).pipe(Effect.provide(env())),
	);

	it.effect("drops every table, the ledger included, and migrates again", () =>
		Effect.gen(function* () {
			yield* dbMigrate([main], connectFromEnv);
			const client = createClient({ url: `file:${join(dir, "main.db")}` });
			yield* Effect.promise(() => client.execute("CREATE TABLE stray (id INTEGER)"));
			const [fresh] = yield* dbFresh([main], connectFromEnv);
			expect(formatReport(fresh!)).toBe(
				[
					"main:",
					"  dropped space_migrations, todos, tags, stray",
					"  applied 0001_todos",
					"  applied 0002_tags",
				].join("\n"),
			);
			const { rows } = yield* Effect.promise(() =>
				client.execute("SELECT name FROM sqlite_master WHERE name = 'stray'"),
			);
			client.close();
			expect(rows).toEqual([]);
		}).pipe(Effect.provide(env())),
	);

	// `out` is the App's folder in .space/: "" in a Stack of one App, else the App's name.
	it.effect.each(["", "web"])(
		"runs database/<name>/seed.ts with the database's Models (.space/%s)",
		(out) =>
			Effect.gen(function* () {
				// Inside the package, so the fixture's imports of spacefn and effect resolve.
				const root = yield* Effect.promise(() => mkdtemp(join(import.meta.dirname, ".seed-")));
				yield* Effect.addFinalizer(() =>
					Effect.promise(() => rm(root, { recursive: true, force: true })),
				);
				const files = {
					[join(".space", out, "db/main.ts")]: [
						'import { database } from "spacefn/internal/runtime";',
						"export const migrations = [] as const;",
						'export default class MainDb extends database<MainDb, {}>()({ name: "main", migrations, queries: {} }) {}',
					],
					"database/main/seed.ts": [
						'import { Effect, Schema } from "effect";',
						'import { Model } from "spacefn";',
						`import MainDb from "../../${join(".space", out, "db/main.ts")}";`,
						'class Todo extends Model.Class<Todo>("Todo")({ id: Model.Id }, { table: "todos", db: MainDb }) {}',
						"export default Effect.gen(function* () {",
						"\tyield* Todo.create({});",
						"\tyield* Todo.create({});",
						"});",
					],
				};
				for (const [file, lines] of Object.entries(files))
					yield* Effect.promise(async () => {
						await mkdir(join(root, file, ".."), { recursive: true });
						await writeFile(join(root, file), lines.join("\n"));
					});

				yield* dbMigrate([main], connectFromEnv);
				const reports = yield* dbSeed([main, edge], connectFromEnv, root, () => out);
				expect(reports.map(formatReport)).toEqual([
					"main: ran database/main/seed.ts",
					"edge (d1): the CLI can't reach it; it migrates when the app starts",
				]);
				const client = createClient({ url: `file:${join(dir, "main.db")}` });
				const { rows } = yield* Effect.promise(() =>
					client.execute("SELECT COUNT(*) AS n FROM todos"),
				);
				client.close();
				expect(rows[0]?.n).toBe(2);
				const [none] = yield* dbSeed(
					[{ ...main, name: "other", binding: "DB_MAIN" }],
					connectFromEnv,
					root,
				);
				expect(formatReport(none!)).toBe("other: no database/other/seed.ts");
			}).pipe(Effect.scoped, Effect.provide(env())),
	);

	it.effect("reads the App's env variables, and leaves nothing behind when it fails", () =>
		Effect.gen(function* () {
			const root = yield* Effect.promise(() => mkdtemp(join(import.meta.dirname, ".seed-")));
			yield* Effect.addFinalizer(() =>
				Effect.promise(() => rm(root, { recursive: true, force: true })),
			);
			const seed = [
				'import { Effect } from "effect";',
				'import { Model } from "spacefn";',
				'import MainDb from "../../.space/db/main.ts";',
				'import { SeedTodos } from "../../infra/env.ts";',
				'class Todo extends Model.Class<Todo>("Todo")({ id: Model.Id }, { table: "todos", db: MainDb }) {}',
				"export default Effect.gen(function* () {",
				"\tconst n = yield* SeedTodos;",
				"\tfor (let i = 0; i < n; i++) yield* Todo.create({});",
				'\tif (n > 2) return yield* Effect.fail("too many");',
				"});",
			];
			const write = (file: string, lines: readonly string[]) =>
				Effect.promise(async () => {
					await mkdir(join(root, file, ".."), { recursive: true });
					await writeFile(join(root, file), lines.join("\n"));
				});
			yield* write(".space/db/main.ts", [
				'import { database } from "spacefn/internal/runtime";',
				"export const migrations = [] as const;",
				'export default class MainDb extends database<MainDb, {}>()({ name: "main", migrations, queries: {} }) {}',
			]);
			yield* write("infra/env.ts", [
				'import { Env } from "spacefn";',
				'export const SeedTodos = Env.int("SEED_TODOS");',
			]);
			const count = Effect.promise(async () => {
				const client = createClient({ url: `file:${join(dir, "main.db")}` });
				const { rows } = await client.execute("SELECT COUNT(*) AS n FROM todos");
				client.close();
				return rows[0]?.n;
			});
			const vars = () => [{ file: "infra/env.ts", exportName: "SeedTodos" }];

			yield* write("database/main/seed.ts", seed);
			const run = (todos: string) =>
				dbSeed([main], connectFromEnv, root, () => "", vars).pipe(
					Effect.provide(
						ConfigProvider.layer(
							ConfigProvider.fromUnknown({
								DB_MAIN_URL: `file:${join(dir, "main.db")}`,
								SEED_TODOS: todos,
							}),
						),
					),
				);

			yield* dbMigrate([main], connectFromEnv);
			expect((yield* Effect.exit(run("3")))._tag).toBe("Failure");
			expect(yield* count).toBe(0);
			yield* run("2");
			expect(yield* count).toBe(2);
		}).pipe(Effect.scoped, Effect.provide(env())),
	);
});
