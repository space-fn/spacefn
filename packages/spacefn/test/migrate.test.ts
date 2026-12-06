import { SqliteClient } from "@effect/sql-sqlite-node";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Reactivity } from "effect/reactivity";
import { SqlClient } from "effect/sql";

import { transactional, type DbConnection } from "../src/db/connection.ts";
import { applyMigrations, LEDGER, migrationStatus } from "../src/db/migrate.ts";

const Sqlite = SqliteClient.layer({ filename: ":memory:" }).pipe(Layer.provide(Reactivity.layer));

const connect = Effect.gen(function* () {
	return transactional(yield* SqlClient.SqlClient);
});

const todos = {
	id: "0001_todos",
	sql: "CREATE TABLE todos (id INTEGER PRIMARY KEY, title TEXT NOT NULL);",
};
const notes = {
	id: "0002_notes",
	sql: "ALTER TABLE todos ADD COLUMN note TEXT;\nCREATE INDEX todos_title ON todos (title);",
};

const tables = (db: DbConnection) =>
	db.sql
		.unsafe<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
		.pipe(Effect.map((rows) => rows.map((r) => r.name)));

describe("applyMigrations", () => {
	it.effect("applies pending migrations once, in order", () =>
		Effect.gen(function* () {
			const db = yield* connect;
			expect(yield* applyMigrations(db, [todos, notes])).toEqual(["0001_todos", "0002_notes"]);
			expect(yield* applyMigrations(db, [todos, notes])).toEqual([]);
			expect(yield* tables(db)).toEqual([LEDGER, "todos"]);
		}).pipe(Effect.provide(Sqlite)),
	);

	it.effect("goes on when another instance applied a migration first", () =>
		Effect.gen(function* () {
			const db = yield* connect;
			// The other instance wins each race just before this one's statements run.
			const racing: DbConnection = {
				...db,
				atomic: (list) =>
					list.some((s) => s.sql.startsWith(`INSERT INTO ${LEDGER}`))
						? Effect.andThen(db.atomic(list), db.atomic(list))
						: db.atomic(list),
			};
			expect(yield* applyMigrations(racing, [todos, notes])).toEqual([]);
			expect(yield* applyMigrations(db, [todos, notes])).toEqual([]);
			const broken = { id: "0003_broken", sql: "CREATE TABLE todos (id INTEGER);" };
			expect((yield* Effect.flip(applyMigrations(db, [todos, notes, broken])))._tag).toBe(
				"SqlError",
			);
		}).pipe(Effect.provide(Sqlite)),
	);

	it.effect("runs a migration that asks for no transaction one statement at a time", () =>
		Effect.gen(function* () {
			const db = yield* connect;
			const atomic: string[][] = [];
			const watched: DbConnection = {
				...db,
				atomic: (list) => {
					atomic.push(list.map((s) => s.sql.split(" ").slice(0, 2).join(" ")));
					return db.atomic(list);
				},
			};
			const loose = { ...notes, transaction: false as const };
			expect(yield* applyMigrations(watched, [todos, loose])).toEqual(["0001_todos", "0002_notes"]);
			// Its ledger row is the only statement of it in a transaction.
			expect(atomic.at(-1)).toEqual(["INSERT INTO"]);
			expect(yield* applyMigrations(watched, [todos, loose])).toEqual([]);

			// One that fails halfway keeps what ran before, and is not recorded.
			const half = {
				id: "0003_half",
				sql: "CREATE TABLE kept (id INTEGER);\nCREATE TABLE todos (id INTEGER);",
				transaction: false as const,
			};
			expect((yield* Effect.flip(applyMigrations(db, [todos, loose, half])))._tag).toBe("SqlError");
			expect(yield* tables(db)).toEqual(["kept", LEDGER, "todos"]);
		}).pipe(Effect.provide(Sqlite)),
	);

	it.effect("runs a failing migration once, and reads the ledger once when it is there", () =>
		Effect.gen(function* () {
			const db = yield* connect;
			yield* applyMigrations(db, [todos]);
			const ran: string[] = [];
			const watched: DbConnection = {
				...db,
				atomic: (list) => {
					ran.push(...list.map((s) => s.sql));
					return db.atomic(list);
				},
			};
			expect(yield* applyMigrations(watched, [todos])).toEqual([]);
			expect(ran).toEqual([]);
			const broken = { id: "0003_broken", sql: "CREATE TABLE todos (id INTEGER);" };
			yield* Effect.flip(applyMigrations(watched, [todos, broken]));
			expect(ran.filter((sql) => sql === "CREATE TABLE todos (id INTEGER)")).toHaveLength(1);
		}).pipe(Effect.provide(Sqlite)),
	);

	it.effect("refuses a migration edited after it was applied", () =>
		Effect.gen(function* () {
			const db = yield* connect;
			yield* applyMigrations(db, [todos]);
			const error = yield* Effect.flip(
				applyMigrations(db, [{ ...todos, sql: `${todos.sql}\n-- edited` }]),
			);
			expect(error).toMatchObject({ _tag: "MigrationError", reason: "changed", id: "0001_todos" });
		}).pipe(Effect.provide(Sqlite)),
	);

	it.effect("rolls back a failing migration with its ledger row", () =>
		Effect.gen(function* () {
			const db = yield* connect;
			const broken = { id: "0002_broken", sql: "CREATE TABLE a (x);\nNOT SQL;" };
			const error = yield* Effect.flip(applyMigrations(db, [todos, broken]));
			expect(error._tag).toBe("SqlError");
			expect(yield* tables(db)).toEqual([LEDGER, "todos"]);
			const status = yield* migrationStatus(db, [todos, broken]);
			expect(status.migrations.map((m) => m.state)).toEqual(["applied", "pending"]);
		}).pipe(Effect.provide(Sqlite)),
	);

	it.effect("rejects ids that aren't plain names", () =>
		Effect.gen(function* () {
			const db = yield* connect;
			const error = yield* Effect.flip(applyMigrations(db, [{ id: "1; DROP", sql: "SELECT 1" }]));
			expect(error).toMatchObject({ reason: "invalid-id" });
		}).pipe(Effect.provide(Sqlite)),
	);
});

describe("migrationStatus", () => {
	it.effect("reports pending, changed and unknown migrations", () =>
		Effect.gen(function* () {
			const db = yield* connect;
			yield* applyMigrations(db, [todos, notes]);
			const status = yield* migrationStatus(db, [
				{ ...todos, sql: `${todos.sql} -- edited` },
				{ id: "0003_tags", sql: "CREATE TABLE tags (id INTEGER);" },
			]);
			expect(status).toEqual({
				migrations: [
					{ id: "0001_todos", state: "changed" },
					{ id: "0003_tags", state: "pending" },
				],
				unknown: ["0002_notes"],
			});
		}).pipe(Effect.provide(Sqlite)),
	);
});
