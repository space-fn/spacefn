import type { Dirent } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { SqlError } from "../error.ts";
import { analyzeQuery, type AnalyzedQuery } from "../infer.ts";
import { namespaceName } from "../query-file.ts";
import { compileScript, isMigration, replay, type SchemaOp } from "../schema/index.ts";
import type { SchemaSnapshot } from "../schema/snapshot.ts";
import { scratchDatabase } from "./scratch.ts";

const listOrEmpty = (dir: string) =>
	readdir(dir).catch((error: NodeJS.ErrnoException) => {
		if (error.code === "ENOENT") return [] as string[];
		throw error;
	});

/** One migration file, loaded: its steps and their SQLite SQL. */
export interface LoadedMigration {
	/** File name without `.ts`, e.g. `2026_12_04_120000_create_shops`. */
	readonly id: string;
	readonly ops: readonly SchemaOp[];
	/** The steps compiled for SQLite, the dialect `.sql` queries are checked on. */
	readonly sql: string;
	/** `false` when it runs outside a transaction. */
	readonly transaction?: false | undefined;
}

/** Loads a TypeScript module, e.g. with Vite's `runnerImport`. */
export type ImportModule = (file: string) => Promise<Record<string, unknown>>;

/**
 * Node's own `import()`, which strips the types of a migration file. The
 * query string loads the file afresh each time, so `space dev` sees edits.
 */
export const nativeImport: ImportModule = (file) =>
	import(`${pathToFileURL(file).href}?t=${Date.now()}`) as Promise<Record<string, unknown>>;

const FILE = /^\d{4}_\d{2}_\d{2}_\d{6}_[a-z0-9_]+\.ts$/;

/**
 * Loads `<db>/migrations/<timestamp>_<name>.ts`, ordered by name (so by
 * timestamp), skipping `_` drafts and tests. A missing folder means none.
 */
export async function scanMigrations(
	dir: string,
	importModule: ImportModule,
): Promise<LoadedMigration[]> {
	const names = (await listOrEmpty(dir))
		.filter((name) => /\.[cm]?ts$/.test(name) && !name.startsWith("_") && !name.includes(".test."))
		.sort();
	const migrations: LoadedMigration[] = [];
	for (const name of names) {
		if (!FILE.test(name))
			throw new SqlError(
				"MIGRATION_NAME",
				`Migration ${name} must be named YYYY_MM_DD_HHMMSS_name.ts (e.g. 2026_12_04_120000_create_shops.ts)`,
				{ file: name, hint: "Rename the file to a timestamp and a snake_case name." },
			);
		const module = await importModule(join(dir, name)).catch((cause: unknown) => {
			throw new SqlError(
				"MIGRATION_LOAD",
				`Could not load migration ${name}: ${cause instanceof Error ? cause.message : String(cause)}`,
				{ file: name, hint: "Fix the error above." },
			);
		});
		if (!isMigration(module.default))
			throw new SqlError("MIGRATION_EXPORT", `Migration ${name} has no Migration default export`, {
				file: name,
				hint: "End it with `export default Migration.make((schema) => ...)`.",
			});
		const ops = module.default.ops;
		let sql: string;
		try {
			sql = compileScript(ops, "sqlite");
		} catch (cause) {
			throw new SqlError("MIGRATION_UNSUPPORTED", `${name}: ${(cause as Error).message}`, {
				file: name,
			});
		}
		migrations.push({
			id: name.replace(/\.[cm]?ts$/, ""),
			ops,
			sql,
			transaction: module.default.transaction,
		});
	}
	return migrations;
}

/** Replays the migrations into their schema, with the file that doesn't fit when one doesn't. */
export function snapshotOf(migrations: readonly LoadedMigration[]): SchemaSnapshot {
	try {
		return replay(migrations, "sqlite");
	} catch (cause) {
		const message = (cause as Error).message;
		const id = message.split(":")[0];
		throw new SqlError("MIGRATION_SCHEMA", message, {
			...(id ? { file: `${id}.ts` } : {}),
			hint: "A migration can only change tables and columns the migrations before it made.",
		});
	}
}

/** `*.sql` files under `dir`, relative and `/`-separated, skipping `_` files and folders (drafts). */
const queryFiles = async (dir: string, prefix = ""): Promise<string[]> => {
	const entries: Dirent[] = await readdir(dir, { withFileTypes: true }).catch(
		(error: NodeJS.ErrnoException) => {
			if (error.code === "ENOENT") return [];
			throw error;
		},
	);
	const files: string[] = [];
	for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
		if (entry.name.startsWith("_")) continue;
		const rel = prefix + entry.name;
		if (entry.isDirectory()) files.push(...(await queryFiles(join(dir, entry.name), `${rel}/`)));
		else if (entry.name.endsWith(".sql")) files.push(rel);
	}
	return files;
};

/**
 * Reads and checks every `*.sql` query in `dir` against the migrated schema.
 * A subfolder is a namespace: `todos/mark-done.sql` is `todos.markDone`. Any
 * mismatch throws, so a bad query stops the build.
 */
export async function scanQueries(
	dir: string,
	migrations: readonly { readonly sql: string }[],
	snapshot?: SchemaSnapshot,
): Promise<AnalyzedQuery[]> {
	const files = await queryFiles(dir);
	if (files.length === 0) return [];

	const scratch = await scratchDatabase(migrations, snapshot);
	// Each name is a query or a folder; `db.todos` can't be both a function and an object.
	const owners = new Map<string, { kind: "query" | "folder"; file: string }>();
	const claim = (name: string, kind: "query" | "folder", file: string) => {
		const owner = owners.get(name);
		if (owner && (owner.kind === "query" || kind === "query"))
			throw new SqlError("QUERY_DUP", `${name} is given by both ${owner.file} and ${file}`, {
				file,
				hint: "Rename one of them.",
			});
		owners.set(name, { kind, file });
	};
	const queries: AnalyzedQuery[] = [];
	for (const file of files) {
		const analyzed = await analyzeQuery(scratch, file, await readFile(join(dir, file), "utf8"));
		const space = file
			.split("/")
			.slice(0, -1)
			.map((folder) => namespaceName(folder, file));
		for (let i = 1; i <= space.length; i++) claim(space.slice(0, i).join("."), "folder", file);
		const name = [...space, analyzed.name].join(".");
		claim(name, "query", file);
		queries.push({ ...analyzed, name });
	}
	return queries;
}
