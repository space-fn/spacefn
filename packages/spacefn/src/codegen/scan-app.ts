import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";

import { Effect } from "effect";

import { SpaceError } from "../errors.ts";
import type { AnalyzedQuery } from "../sql/index.ts";
import {
	nativeImport,
	scanMigrations,
	scanQueries,
	snapshotOf,
	type ImportModule,
	type LoadedMigration,
} from "../sql/node/index.ts";
import type { SchemaSnapshot } from "../sql/schema/index.ts";
import { CODE_FILE } from "./route-path.ts";

export interface DbFolder {
	/** Folder name under `database/`. */
	readonly name: string;
	readonly migrations: readonly LoadedMigration[];
	/** The schema the migrations leave. */
	readonly snapshot: SchemaSnapshot;
	/** Queries already checked against the migrated schema. */
	readonly queries: readonly AnalyzedQuery[];
}

/**
 * What an App's folder (`app/`, or `app/<name>/` among several) contains, as
 * plain data. Folder listings are raw file names (relative, `/`-separated,
 * sorted); the planner decides which ones count.
 */
export interface AppTree {
	/** Whether `<dir>/entry.ts` exists; every App has one. */
	readonly entry: boolean;
	/** Whether `<dir>/head.ts` exists: the head every Effect UI page shares. */
	readonly head: boolean;
	/** Every file under `<dir>/routes/`, recursively: routes, pages, `_middleware.ts` and private files. */
	readonly routes: readonly string[];
	/** Files directly inside each folder. */
	readonly durableObjects: readonly string[];
	readonly workflows: readonly string[];
	readonly assets: readonly string[];
	/** Every file under the App's `<dir>/public/`, recursively. */
	readonly public: readonly string[];
	/** Whether the app root still has a `public/`, which Apps no longer read. */
	readonly rootPublic: boolean;
	/** The folders of `database/`, which every App shares. */
	readonly db: readonly DbFolder[];
	/** Source of each code file in `<dir>/routes/`, to tell Effect UI pages from routes. */
	readonly routeSources: Readonly<Record<string, string>>;
	/** The `.ts` files in the app's code folders, from the app root: where `*.server.ts` files are. */
	readonly codeFiles: readonly string[];
	/** The `api.ts` files, from the app root, that declare a Channel: AWS runs none. */
	readonly channelFiles: readonly string[];
	/**
	 * The code files, from the app root, that declare a Mailable or a
	 * Notification with a `queue`: the manifest imports them, so the Job the
	 * framework builds for each queue knows its classes.
	 */
	readonly queuedFiles: readonly string[];
	/** The tags of the Events the code files declare, sorted: `Register["events"]`. */
	readonly eventTags: readonly string[];
	/** Each file under `<dir>/lang/` (`<locale>/<namespace>.json`), with its source. */
	readonly lang: Readonly<Record<string, string>>;
	/** The root `.gitignore`, for the check that generated folders are ignored. */
	readonly gitignore: string | undefined;
}

const io = (file: string) => (cause: unknown) =>
	new SpaceError({ code: "SCAN_IO", message: `Could not read: ${String(cause)}`, file });

const missingIsEmpty =
	<A>(fallback: A) =>
	(error: NodeJS.ErrnoException) => {
		if (error.code === "ENOENT" || error.code === "ENOTDIR") return fallback;
		throw error;
	};

const byName = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

const listFiles = (dir: string, recursive: boolean) =>
	Effect.tryPromise({
		try: async () => {
			const entries = await readdir(dir, { recursive, withFileTypes: true }).catch(
				missingIsEmpty([]),
			);
			return entries
				.filter((entry) => entry.isFile())
				.map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join("/"))
				.sort(byName);
		},
		catch: io(dir),
	});

const exists = (file: string) =>
	Effect.tryPromise({
		try: () => readFile(file).then(() => true, missingIsEmpty(false)),
		catch: io(file),
	});

/** SQL problems keep their stable code and point at the file under `database/`. */
const fromSql = (dbName: string, folder: "migrations" | "queries") => (cause: unknown) => {
	const error = cause as { code?: string; message?: string; hint?: string; file?: string };
	return new SpaceError({
		code: error.code ?? "DB_SCAN",
		message: error.message ?? String(cause),
		file: `database/${dbName}/${error.file ? `${folder}/${error.file}` : folder}`,
		...(error.hint ? { hint: error.hint } : {}),
	});
};

const scanDb = Effect.fnUntraced(function* (dir: string, name: string, importModule: ImportModule) {
	const { migrations, snapshot } = yield* Effect.tryPromise({
		try: async () => {
			const migrations = await scanMigrations(join(dir, "migrations"), importModule);
			return { migrations, snapshot: snapshotOf(migrations) };
		},
		catch: fromSql(name, "migrations"),
	});
	const queries = yield* Effect.tryPromise({
		try: () => scanQueries(join(dir, "queries"), migrations, snapshot),
		catch: fromSql(name, "queries"),
	});
	return { name, migrations, snapshot, queries } satisfies DbFolder;
});

const readText = (file: string) =>
	Effect.tryPromise({ try: () => readFile(file, "utf8"), catch: io(file) });

const SERVER_FILE = /^(.*)\.server\.tsx?$/;
const DECLARES_CLASS = /\b(?:Mailable|Notification)\.Class\b/;
const NAMES_QUEUE = /\bqueue\s*:/;

const DECLARES_EVENT = /\bEvent\.Class<[^>]*>\(\s*(["'])([^"']+)\1/g;

/**
 * Reads the code files, not tests, once: those that declare a Mailable or a
 * Notification naming a queue, and the tags of the Events they declare.
 */
const sourcesOf = (root: string, codeFiles: readonly string[]) =>
	Effect.map(
		Effect.forEach(
			codeFiles.filter((file) => !/\.test\.tsx?$/.test(file)),
			(file) =>
				Effect.map(readText(join(root, file)), (text) => ({
					queued: DECLARES_CLASS.test(text) && NAMES_QUEUE.test(text) ? [file] : [],
					events: [...text.matchAll(DECLARES_EVENT)].map((match) => match[2]!),
				})),
		),
		(found) => ({
			queuedFiles: found.flatMap((one) => one.queued),
			eventTags: [...new Set(found.flatMap((one) => one.events))].sort(),
		}),
	);
const DECLARES_CHANNEL = /\bChannel\.(?:make|presence)\s*\(/;

/** The shared files beside an `*.server.ts`, where Channels are declared, that declare one. */
const channelFilesOf = (root: string, codeFiles: readonly string[]) =>
	Effect.gen(function* () {
		const present = new Set(codeFiles);
		const shared = codeFiles.flatMap((file) => {
			const base = SERVER_FILE.exec(file)?.[1];
			return base === undefined
				? []
				: [`${base}.ts`, `${base}.tsx`].filter((candidate) => present.has(candidate));
		});
		const found: string[] = [];
		for (const file of shared)
			if (DECLARES_CHANNEL.test(yield* readText(join(root, file)))) found.push(file);
		return found;
	});

/**
 * Reads an App's folder, `<root>/<dir>`, into an {@link AppTree}. A missing
 * folder is an empty listing. `folders` are the app's code folders, searched
 * for `*.server.ts` files. Migrations are loaded with `importModule`.
 */
export const scanApp = Effect.fnUntraced(function* (
	root: string,
	dir = "app",
	folders: readonly string[] = [],
	importModule: ImportModule = nativeImport,
): Effect.fn.Return<AppTree, SpaceError> {
	const app = join(root, dir);
	const flat = (folder: string) => listFiles(join(app, folder), false);
	const dbNames = yield* Effect.tryPromise({
		try: async () =>
			(await readdir(join(root, "database"), { withFileTypes: true }).catch(missingIsEmpty([])))
				.filter((entry) => entry.isDirectory() && !entry.name.startsWith("_"))
				.map((entry) => entry.name)
				.sort(byName),
		catch: io("database"),
	});

	const routes = yield* listFiles(join(app, "routes"), true);
	const routeSources: Record<string, string> = {};
	for (const file of routes)
		if (CODE_FILE.test(file)) routeSources[file] = yield* readText(join(app, "routes", file));

	const codeFiles = yield* Effect.map(
		Effect.forEach(folders, (folder) =>
			Effect.map(listFiles(join(root, folder), true), (files) =>
				files
					.filter((file) => /\.tsx?$/.test(file) && !file.split("/").includes("node_modules"))
					.map((file) => `${folder}/${file}`),
			),
		),
		(lists) => lists.flat().sort(byName),
	);

	const lang: Record<string, string> = {};
	for (const file of yield* listFiles(join(app, "lang"), true))
		lang[file] = yield* readText(join(app, "lang", file));

	return {
		entry: yield* exists(join(app, "entry.ts")),
		head: yield* exists(join(app, "head.ts")),
		routes,
		durableObjects: yield* flat("durable-objects"),
		workflows: yield* flat("workflows"),
		assets: yield* flat("assets"),
		public: yield* listFiles(join(app, "public"), true),
		rootPublic: dir !== "." && existsSync(join(root, "public")),
		db: yield* Effect.forEach(dbNames, (name) =>
			scanDb(join(root, "database", name), name, importModule),
		),
		routeSources,
		lang,
		codeFiles,
		channelFiles: yield* channelFilesOf(root, codeFiles),
		...(yield* sourcesOf(root, codeFiles)),
		gitignore: yield* Effect.tryPromise({
			try: () => readFile(join(root, ".gitignore"), "utf8").catch(missingIsEmpty(undefined)),
			catch: io(".gitignore"),
		}),
	};
});
