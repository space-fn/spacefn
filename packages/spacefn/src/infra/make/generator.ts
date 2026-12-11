// What a `make:*` generator is, and what generators share: names, and writing
// files without overwriting anything.
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { Effect } from "effect";
import { Flag, type Command } from "effect/cli";
import { SpaceError } from "spacefn/internal/runtime";

/** A file a generator created or added to, or left as it was. */
export interface Written {
	readonly file: string;
	readonly action: "created" | "updated" | "kept";
}

/** What a generator did: the files, and what to do next when it can't do it itself. */
export type Made =
	| readonly Written[]
	| { readonly written: readonly Written[]; readonly next: string };

/**
 * `space make:<name>`: its arguments and flags are an Effect CLI config, and
 * `run` writes the files. List it in `make/index.ts`.
 */
export interface Generator<C extends Command.Command.Config = any, M extends Made = Made> {
	readonly name: string;
	readonly description: string;
	readonly config: C;
	readonly run: (
		root: string,
		input: Command.Command.Config.Infer<C>,
	) => Effect.Effect<M, SpaceError>;
}

export const generator = <const C extends Command.Command.Config, M extends Made>(
	definition: Generator<C, M>,
): Generator<C, M> => definition;

export const makeError = (message: string, hint: string, file?: string) =>
	new SpaceError({ code: "MAKE", message, hint, ...(file === undefined ? {} : { file }) });

// Names

/** `OrderItem`, `order-item`, `order_item` and `order item` are all `["order", "item"]`. */
export const words = (name: string): readonly string[] =>
	name
		.replace(/([a-z0-9])([A-Z])/g, "$1 $2")
		.replace(/([A-Z])([A-Z][a-z])/g, "$1 $2")
		.split(/[^A-Za-z0-9]+/)
		.filter(Boolean)
		.map((word) => word.toLowerCase());

const capitalize = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

export const pascal = (name: string) => words(name).map(capitalize).join("");
export const kebab = (name: string) => words(name).join("-");
export const snake = (name: string) => words(name).join("_");

/** English plural of the last word: `category` is `categories`, `box` is `boxes`. */
export const plural = (word: string): string =>
	/[^aeiou]y$/i.test(word)
		? `${word.slice(0, -1)}ies`
		: /(s|x|z|ch|sh)$/i.test(word)
			? `${word}es`
			: `${word}s`;

const pluralWords = (name: string) => {
	const all = [...words(name)];
	all.push(plural(all.pop() ?? ""));
	return all;
};

/** `OrderItem` is `order_items`, a Model's table. */
export const tableName = (name: string) => pluralWords(name).join("_");
/** `OrderItem` is `order-items`, a Model's module. */
export const moduleName = (name: string) => pluralWords(name).join("-");

/** A name an identifier can be: a class, Job, Event or Mailable. */
export const className = (name: string, what: string) =>
	Effect.gen(function* () {
		const result = pascal(name);
		if (!/^[A-Z][A-Za-z0-9]*$/.test(result))
			return yield* makeError(
				`${JSON.stringify(name)} can't name a ${what}`,
				"Use letters and digits, e.g. ShopCreated.",
			);
		return result;
	});

// Folders

const folders = (dir: string) =>
	Effect.promise(async () =>
		existsSync(dir)
			? (await readdir(dir, { withFileTypes: true }))
					.filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
					.map((entry) => entry.name)
					.sort()
			: [],
	);

export const moduleOption = Flag.String("module").pipe(
	Flag.withDescription("Its module: a folder in modules/. Default: the only one"),
	Flag.optional,
);

/** The module a file goes in: `--module`, or the only one in `modules/`. */
export const pickModule = (root: string, name: string | undefined) =>
	Effect.gen(function* () {
		if (name !== undefined) return kebab(name);
		const modules = yield* folders(join(root, "modules"));
		if (modules.length === 1) return modules[0]!;
		return yield* makeError(
			modules.length === 0 ? "There are no modules yet" : "Which module?",
			modules.length === 0
				? "Make one with space make:module <name>, or pass --module <name>."
				: `Pass --module with one of ${modules.join(", ")}.`,
		);
	});

/** Where the app declares Resources: `infra/` beside a Cloudflare Stack's `infra/app.ts`, else `config/`. */
export const resourceDir = (root: string): "infra" | "config" =>
	existsSync(join(root, "infra", "app.ts")) ? "infra" : "config";

/**
 * Database `db` as code imports it: its `Database.make` export in `config/db.ts`
 * (or `infra/db.ts`), e.g. `{ name: "Main", from: "#config/db.ts" }`. Before
 * it is declared, the name it would have.
 */
export const dbExport = (root: string, db: string) => {
	const dir = resourceDir(root);
	let source = "";
	try {
		source = readFileSync(join(root, dir, "db.ts"), "utf8");
	} catch {}
	const declared = new RegExp(`export const (\\w+) = Database\\.make\\(\\s*["']${db}["']`).exec(
		source,
	)?.[1];
	return { name: declared ?? pascal(db), from: `#${dir}/db.ts` };
};

/** The database a Model or migration is for: `--db`, or the only folder in `database/`. */
export const pickDb = (root: string, name: string | undefined) =>
	Effect.gen(function* () {
		const dbs = yield* folders(join(root, "database"));
		if (name !== undefined) {
			if (dbs.includes(name)) return name;
			return yield* makeError(
				`There is no database/${name}/`,
				dbs.length === 0
					? `Declare a database with Database.make in ${resourceDir(root)}/db.ts, and make its folder in database/.`
					: `The databases are ${dbs.join(", ")}.`,
			);
		}
		if (dbs.length === 1) return dbs[0]!;
		return yield* makeError(
			dbs.length === 0 ? "There are no databases yet" : "Which database?",
			dbs.length === 0
				? `Declare one with Database.make in ${resourceDir(root)}/db.ts, and make its folder in database/.`
				: `Pass --db with one of ${dbs.join(", ")}.`,
		);
	});

// Files

/** Writes a new file; one that is there already is an error. */
export const createFile = (root: string, file: string, content: string) =>
	Effect.gen(function* () {
		const path = join(root, file);
		if (existsSync(path))
			return yield* makeError(`${file} is there already`, "Pick another name, or remove it.", file);
		yield* Effect.promise(async () => {
			await mkdir(dirname(path), { recursive: true });
			await writeFile(path, content);
		});
		return { file, action: "created" } satisfies Written as Written;
	});

/** An import a generated block needs: named, or a default. */
export interface Import {
	readonly from: string;
	readonly names?: readonly string[];
	readonly default?: string;
}

const renderImport = ({ from, names = [], default: name }: Import) =>
	`import ${[name, names.length > 0 ? `{ ${names.join(", ")} }` : undefined]
		.filter(Boolean)
		.join(", ")} from "${from}";`;

const IMPORT = /^import\s[^;]*;\s*$/gm;

/** Adds what `source` doesn't import yet: names to a one-line import of the module, or a new line. */
export const addImports = (source: string, imports: readonly Import[]): string => {
	let result = source;
	const missing: Import[] = [];
	for (const wanted of imports) {
		const quoted = `"${wanted.from}"`;
		const lines = result.split("\n");
		const index = lines.findIndex((line) => line.startsWith("import ") && line.includes(quoted));
		if (index === -1) {
			missing.push(wanted);
			continue;
		}
		const line = lines[index]!;
		if (wanted.default !== undefined && !new RegExp(`^import ${wanted.default}\\b`).test(line)) {
			missing.push({ from: wanted.from, default: wanted.default });
		}
		const names = (wanted.names ?? []).filter(
			(name) => !new RegExp(`[{,\\s]${name}[,\\s}]`).test(line),
		);
		if (names.length === 0) continue;
		const braces = /\{([^}]*)\}/.exec(line);
		if (!braces || line.startsWith("import type ")) {
			missing.push({ from: wanted.from, names });
			continue;
		}
		const merged = [
			...braces[1]!
				.split(",")
				.map((name) => name.trim())
				.filter(Boolean),
			...names,
		];
		lines[index] = line.replace(braces[0], `{ ${merged.join(", ")} }`);
		result = lines.join("\n");
	}
	if (missing.length === 0) return result;
	const added = missing.map(renderImport).join("\n");
	const last = [...result.matchAll(IMPORT)].at(-1);
	if (!last) return `${added}\n\n${result}`;
	const end = last.index + last[0].trimEnd().length;
	return `${result.slice(0, end)}\n${added}${result.slice(end)}`;
};

/**
 * Adds a declaration to a module's file, like `models.ts`, with the imports it
 * lacks, or writes the file. A declaration of the same name is an error.
 */
export const appendToFile = (
	root: string,
	file: string,
	declaration: {
		readonly name: string;
		readonly imports: readonly Import[];
		readonly code: string;
	},
) =>
	Effect.gen(function* () {
		const path = join(root, file);
		if (!existsSync(path))
			return yield* createFile(
				root,
				file,
				`${addImports("", declaration.imports).trimEnd()}\n\n${declaration.code}`,
			);
		const source = yield* Effect.promise(() => readFile(path, "utf8"));
		if (new RegExp(`\\b(class|const|function|let)\\s+${declaration.name}\\b`).test(source))
			return yield* makeError(
				`${file} already declares ${declaration.name}`,
				"Pick another name.",
				file,
			);
		const updated = `${addImports(source, declaration.imports).trimEnd()}\n\n${declaration.code}`;
		yield* Effect.promise(() => writeFile(path, updated));
		return { file, action: "updated" } satisfies Written as Written;
	});

/**
 * Adds a Query's or Command's handler to the `Api.handle({ ... })` of a module's
 * `api.server.ts`, or writes the file. A handler of the same name is an error.
 */
export const addHandler = (
	root: string,
	module: string,
	handler: { readonly name: string; readonly imports: readonly Import[]; readonly code: string },
) =>
	Effect.gen(function* () {
		const file = `modules/${module}/api.server.ts`;
		const imports = [{ from: "spacefn", names: ["Api"] }, ...handler.imports];
		const entry = `\t${handler.name}: ${handler.code},`;
		const path = join(root, file);
		if (!existsSync(path))
			return yield* createFile(
				root,
				file,
				[
					addImports("", imports).trimEnd(),
					"",
					"export default Api.handle({",
					entry,
					"});",
					"",
				].join("\n"),
			);
		const source = yield* Effect.promise(() => readFile(path, "utf8"));
		const start = source.indexOf("Api.handle({");
		const end = source.lastIndexOf("\n});");
		if (start === -1 || end < start)
			return yield* makeError(
				`${file} has no Api.handle({ ... })`,
				`Add ${handler.name} to its handlers by hand.`,
				file,
			);
		if (new RegExp(`^\\s*${handler.name}\\s*:`, "m").test(source.slice(start, end)))
			return yield* makeError(
				`${file} already handles ${handler.name}`,
				"Pick another name.",
				file,
			);
		const before = source.slice(0, end).trimEnd();
		const comma = before.endsWith(",") || before.endsWith("{") ? "" : ",";
		const updated = addImports(`${before}${comma}\n${entry}${source.slice(end)}`, imports);
		yield* Effect.promise(() => writeFile(path, updated));
		return { file, action: "updated" } satisfies Written as Written;
	});
