import { readdirSync, readFileSync } from "node:fs";
import * as path from "node:path";

/** Whether the `package.json` in `dir` depends on spacefn, which makes `dir` an app's root. */
function dependsOnSpacefn(dir: string): boolean {
	try {
		const pkg = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as Record<
			string,
			Record<string, unknown> | undefined
		>;
		return ["dependencies", "devDependencies"].some((field) => pkg[field]?.spacefn !== undefined);
	} catch {
		return false;
	}
}

/** The nearest folder above `filePath` whose `package.json` depends on spacefn, or null outside an app. */
export function findAppRoot(filePath: string): string | null {
	for (let dir = path.dirname(filePath); ; dir = path.dirname(dir)) {
		if (dependsOnSpacefn(dir)) return dir;
		if (dir === path.dirname(dir)) return null;
	}
}

/** The databases of an app, as codegen sees them: folders in `database/`, but not `_drafts`. */
export function dbNames(dbDir: string): string[] {
	try {
		return readdirSync(dbDir, { withFileTypes: true })
			.filter((entry) => entry.isDirectory() && !entry.name.startsWith("_"))
			.map((entry) => entry.name)
			.sort();
	} catch {
		return [];
	}
}

const IMPORTED_DB = /import\s*\{([^}]*)\}\s*from\s*["']#(?:config|infra)\/db(?:\.ts)?["']/;
const DECLARED_DB = /export\s+const\s+(\w+)\s*=\s*Database\.make\(\s*["']([\w-]+)["']/g;

/** The databases `config/db.ts` declares, by their export: `Main` → `main`. */
export function declaredDbs(source: string): ReadonlyMap<string, string> {
	return new Map([...source.matchAll(DECLARED_DB)].map((match) => [match[1]!, match[2]!]));
}

/** The database a source imports from `#config/db.ts` (`import { Main }`), if any. */
export function importedDb(source: string, declared: ReadonlyMap<string, string>): string | null {
	for (const part of IMPORTED_DB.exec(source)?.[1]?.split(",") ?? []) {
		const db = declared.get(part.trim().split(/\s+as\s+/)[0]!);
		if (db) return db;
	}
	return null;
}

/** What the app's `config/db.ts`, or a Cloudflare Stack's `infra/db.ts`, declares. */
function appDbs(root: string): ReadonlyMap<string, string> {
	for (const dir of ["config", "infra"])
		try {
			return declaredDbs(readFileSync(path.join(root, dir, "db.ts"), "utf8"));
		} catch {}
	return new Map();
}

export interface ResolvedDb {
	/** `database/`. */
	readonly dbDir: string;
	/** `database/<name>/`, whose migrations give the schema. */
	readonly targetDb: string;
}

/**
 * Which database a file's SQL runs against: the one whose `queries/` holds
 * it; else, anywhere in the app, the one it imports from `#config/db.ts`; else
 * the app's only database. Null when that can't be told.
 */
export function resolveDb(filePath: string, source?: string): ResolvedDb | null {
	const inQueries = /^(.*[/\\]database)[/\\]([^/\\]+)[/\\]queries[/\\]/.exec(filePath);
	if (inQueries) return { dbDir: inQueries[1]!, targetDb: path.join(inQueries[1]!, inQueries[2]!) };
	const root = findAppRoot(filePath);
	if (!root) return null;
	const dbDir = path.join(root, "database");
	const names = dbNames(dbDir);
	let text = source;
	if (text === undefined)
		try {
			text = readFileSync(filePath, "utf8");
		} catch {
			text = "";
		}
	const imported = importedDb(text, appDbs(root));
	const name =
		imported && names.includes(imported) ? imported : names.length === 1 ? names[0] : null;
	return name ? { dbDir, targetDb: path.join(dbDir, name) } : null;
}
