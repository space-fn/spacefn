import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, test } from "vitest";

import { scanMigrations, snapshotOf } from "../../src/sql/node/scan.ts";
import { migration } from "../migration-fixture.ts";

let root: string;
let dir: string;
const load = (file: string) => import(file) as Promise<Record<string, unknown>>;

beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "space-db-"));
	dir = join(root, "database", "main", "migrations");
	await mkdir(dir, { recursive: true });
});

afterEach(() => rm(root, { recursive: true, force: true }));

test("loads migrations in timestamp order and skips drafts and other files", async () => {
	await writeFile(
		join(dir, "2026_01_02_000000_add_note.ts"),
		migration('schema.table("todos", (t) => { t.text("note").nullable(); });'),
	);
	await writeFile(
		join(dir, "2026_01_01_000000_create_todos.ts"),
		migration('schema.create("todos", (t) => { t.id(); });'),
	);
	await writeFile(join(dir, "notes.md"), "");
	await writeFile(join(dir, "_draft.ts"), "nope");
	const migrations = await scanMigrations(dir, load);
	expect(migrations.map((m) => [m.id, m.sql])).toEqual([
		[
			"2026_01_01_000000_create_todos",
			'CREATE TABLE "todos" (\n\t"id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL\n);',
		],
		["2026_01_02_000000_add_note", 'ALTER TABLE "todos" ADD COLUMN "note" TEXT NULL;'],
	]);
	expect(snapshotOf(migrations).tables.todos?.columns.map((c) => c.name)).toEqual(["id", "note"]);
});

test("rejects names without a timestamp", async () => {
	await writeFile(join(dir, "create.ts"), "");
	await expect(scanMigrations(dir, load)).rejects.toThrow(
		"must be named YYYY_MM_DD_HHMMSS_name.ts",
	);
});

test("rejects a file without a Migration default export", async () => {
	await writeFile(join(dir, "2026_01_01_000000_a.ts"), "export default 1;");
	await expect(scanMigrations(dir, load)).rejects.toThrow("has no Migration default export");
});

test("rejects what SQLite can't run", async () => {
	await writeFile(
		join(dir, "2026_01_01_000000_a.ts"),
		migration('schema.table("todos", (t) => { t.string("url"); });'),
	);
	await expect(scanMigrations(dir, load)).rejects.toThrow(/NOT NULL column todos.url/);
});

test("returns nothing without a migrations folder", async () => {
	expect(await scanMigrations(join(root, "nope"), load)).toEqual([]);
});
