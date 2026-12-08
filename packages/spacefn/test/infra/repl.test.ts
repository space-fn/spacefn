import { mkdir, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";

import { isProduction, stageError } from "../../src/infra/commands/repl.ts";
import { localSqliteFile } from "../../src/infra/db.ts";
import { readsOnly, replInput, replScope } from "../../src/node/repl.ts";
import { fixtureApp, space } from "./fixture.ts";

describe("replInput", () => {
	it("runs a line without yield* as it is", () => {
		expect(replInput("1 + 1")).toEqual({ kind: "code", code: "1 + 1" });
	});

	it("runs an expression with yield* in Effect.gen and returns it", () => {
		expect(replInput("yield* Shop.query().count()")).toEqual({
			kind: "gen",
			code: "Effect.gen(function* () { return (yield* Shop.query().count()\n) })",
		});
	});

	it("keeps a declaration's result under its name", () => {
		expect(replInput("const n = yield* Shop.query().count();")).toEqual({
			kind: "gen",
			code: "Effect.gen(function* () { return (yield* Shop.query().count()\n) })",
			assign: "n",
		});
	});

	it("runs statements as a body when they aren't one expression", () => {
		expect(replInput("for (const x of [1]) yield* Effect.log(x)").code).toBe(
			"Effect.gen(function* () { for (const x of [1]) yield* Effect.log(x)\n })",
		);
	});
});

describe("readsOnly", () => {
	it.each([
		"SELECT * FROM shops",
		"  select 1",
		"WITH s AS (SELECT 1) SELECT * FROM s",
		"EXPLAIN QUERY PLAN SELECT 1",
		"PRAGMA table_info",
		"BEGIN",
		"ROLLBACK",
	])("lets %s through", (sql) => expect(readsOnly(sql)).toBe(true));

	it.each([
		"INSERT INTO shops VALUES (1)",
		"update shops set name = 'x'",
		"DELETE FROM shops",
		"WITH s AS (SELECT 1) DELETE FROM shops",
		"PRAGMA journal_mode = WAL",
		"CREATE TABLE t (a)",
		"DROP TABLE shops",
	])("refuses %s", (sql) => expect(readsOnly(sql)).toBe(false));
});

describe("replScope", () => {
	it("puts each export in scope, the first module's on a clash, and skips default", () => {
		const a = { Post: 1, default: 0 };
		const b = { Post: 2, Comment: 3 };
		const { scope, names, clashes } = replScope(
			[
				["modules/a/models.ts", a],
				["modules/b/models.ts", b],
			],
			{ Effect: "effect" },
		);
		expect(scope).toEqual({ Effect: "effect", Post: 1, Comment: 3 });
		expect(names).toEqual(["Comment", "Post"]);
		expect(clashes).toEqual(["Post from modules/b/models.ts (modules/a/models.ts's is in scope)"]);
	});

	it("never shadows a global", () => {
		const { scope, clashes } = replScope([["modules/a/models.ts", { Effect: 1 }]], { Effect: 0 });
		expect(scope).toEqual({ Effect: 0 });
		expect(clashes).toEqual(["Effect from modules/a/models.ts (spacefn's is in scope)"]);
	});
});

describe("--stage", () => {
	it("names the databases it can't reach", () => {
		expect(stageError([{ name: "main", driver: "postgres" }])).toBeUndefined();
		expect(
			stageError([
				{ name: "main", driver: "libsql" },
				{ name: "app", driver: "d1" },
			])?.message,
		).toBe("space repl --stage reaches Postgres and libSQL only: app uses d1");
	});

	it("asks first on production", () => {
		expect(["prod", "Production", "staging", "preview"].map(isProduction)).toEqual([
			true,
			true,
			false,
			false,
		]);
	});
});

describe("localSqliteFile", () => {
	let root: string;
	beforeAll(async () => {
		root = join(tmpdir(), `space-repl-${process.pid}`);
		const dir = join(root, ".alchemy", "local", "d1");
		await mkdir(dir, { recursive: true });
		const file = (name: string, ids: readonly string[], age: number) => {
			const path = join(dir, `${name}.sqlite`);
			const db = new DatabaseSync(path);
			db.exec("CREATE TABLE space_migrations (id TEXT, checksum TEXT, applied_at TEXT)");
			for (const id of ids) db.prepare("INSERT INTO space_migrations (id) VALUES (?)").run(id);
			db.close();
			const at = new Date(Date.now() - age * 60_000);
			return utimes(path, at, at);
		};
		await file("old", ["0001_posts"], 10);
		await file("new", ["0001_posts", "0002_tags"], 1);
		await file("other", ["0001_users"], 0);
		await file("empty", [], 0);
	});
	afterAll(() => rm(root, { recursive: true, force: true }));

	it("finds the newest file whose ledger is the database's", async () => {
		const found = await localSqliteFile(root, {
			migrations: [{ id: "0001_posts" }, { id: "0002_tags" }],
		});
		expect(found?.file).toBe(join(root, ".alchemy", "local", "d1", "new.sqlite"));
		expect(found?.of).toBe(2);
	});

	it("finds none for a database space dev hasn't run", async () => {
		expect(await localSqliteFile(root, { migrations: [{ id: "0001_comments" }] })).toBeUndefined();
	});
});

describe("space repl", () => {
	let app: Awaited<ReturnType<typeof fixtureApp>>;
	const env = () => ({
		SPACE_DATA_DIR: join(app.data, "dev"),
		AUTH_SECRET: "a".repeat(32),
		APP_URL: "http://app.test",
	});
	const run = async (args: readonly string[], input?: string) => {
		const cli = space(app.root, args, env(), input);
		const code = await cli.exited;
		return { code, log: cli.log() };
	};

	beforeAll(async () => {
		app = await fixtureApp("mini-shopify");
		for (const args of [["key:generate"], ["migrate"]]) {
			const done = await run(args);
			expect(done.code, done.log).toBe(0);
		}
	}, 120_000);
	afterAll(() => app?.cleanup());

	it("runs lines on the App's services, keeping what a line declares", async () => {
		const { code, log } = await run(
			["repl", "--app", "shops"],
			[
				"1 + 1",
				"yield* Effect.succeed(40 + 2)",
				"const n = yield* Shop.query().count()",
				"n + 100",
				'yield* Effect.fail("nope")',
				"n + 7",
				"",
			].join("\n"),
		);
		expect(code, log).toBe(0);
		expect(log).toContain("space repl: shops (dev)");
		expect(log).toMatch(/In scope: Effect, .*\bShop\b/);
		const answers = log
			.split("space> ")
			.slice(1)
			.map((answer) => answer.trim());
		expect(answers.slice(0, 6)).toEqual(["2", "42", "0", "100", "Error: nope", "7"]);
	}, 120_000);

	it("keeps --write for a --stage session", async () => {
		const { code, log } = await run(["repl", "--app", "shops", "--write"]);
		expect(code).not.toBe(0);
		expect(log).toContain("--write is for a --stage session");
	}, 60_000);
});
