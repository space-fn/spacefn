/**
 * What an App declares, for navigation: its Pages (from codegen's `.space/manifest.ts`), its
 * Queries and Commands with their handlers, and its Models, Jobs and Events. Read from disk.
 */
import { readdirSync, readFileSync } from "node:fs";
import * as path from "node:path";

export interface Place {
	file: string;
	offset: number;
}

export interface PageEntry {
	/** `/s/:shop`. */
	path: string;
	file: string;
	/** `SShop`, its name in `AppRoute`. */
	tag: string;
}

export interface ApiEntry {
	name: string;
	kind: "Query" | "Command";
	declared: Place;
	/** Its `Name:` key in `Api.handle({...})` of the `api.server.ts` beside it. */
	handler?: Place;
}

export interface ClassEntry {
	name: string;
	kind: "Model" | "Job" | "Event";
	declared: Place;
}

export interface AppIndex {
	pages: PageEntry[];
	api: Map<string, ApiEntry>;
	classes: Map<string, ClassEntry>;
}

const read = (file: string) => {
	try {
		return readFileSync(file, "utf8");
	} catch {
		return null;
	}
};

const PAGE =
	/\{\s*path:\s*"([^"]*)",\s*params:\s*\[[^\]]*\],\s*file:\s*"([^"]+)",\s*tag:\s*"(\w+)"/g;

/** The Pages codegen found, from every `.space/**\/manifest.ts` of the App. */
export function readPages(root: string): PageEntry[] {
	const manifests = [path.join(root, ".space/manifest.ts")];
	try {
		for (const entry of readdirSync(path.join(root, ".space"), { withFileTypes: true }))
			if (entry.isDirectory()) manifests.push(path.join(root, ".space", entry.name, "manifest.ts"));
	} catch {
		return [];
	}
	const pages = new Map<string, PageEntry>();
	for (const manifest of manifests) {
		const source = read(manifest);
		if (!source) continue;
		for (const m of source.matchAll(PAGE))
			pages.set(m[2]!, { path: m[1]!, file: path.join(root, m[2]!), tag: m[3]! });
	}
	return [...pages.values()];
}

/** Every `.ts` file under `dir`, outside generated and dependency folders. */
function sources(dir: string, depth = 0): string[] {
	let entries: import("node:fs").Dirent[];
	try {
		entries = readdirSync(dir, { withFileTypes: true });
	} catch {
		return [];
	}
	return entries.flatMap((entry) => {
		if (entry.name.startsWith(".") || entry.name === "node_modules") return [];
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) return depth < 6 ? sources(full, depth + 1) : [];
		return /\.tsx?$/.test(entry.name) && !/\.(test|d)\.tsx?$/.test(entry.name) ? [full] : [];
	});
}

const API = /export\s+const\s+(\w+)\s*=\s*(Query|Command)\.make\(/g;
const CLASS = /export\s+class\s+(\w+)\s+extends\s+(Model|Job|Event)\.Class\b/g;

/** The `Name:` keys of `Api.handle({...})` in an `api.server.ts`. */
function handlerKeys(file: string): Map<string, number> {
	const source = read(file);
	const keys = new Map<string, number>();
	if (!source) return keys;
	const at = source.search(/\bApi\.handle\(\s*\{/);
	if (at === -1) return keys;
	let depth = 0;
	const body = source.indexOf("{", at);
	for (let i = body; i < source.length; i++) {
		const ch = source[i];
		if (ch === "{" || ch === "(" || ch === "[") depth++;
		else if (ch === "}" || ch === ")" || ch === "]") {
			if (--depth === 0) break;
		} else if (depth === 1 && /[A-Za-z_$]/.test(ch!) && !/[\w$]/.test(source[i - 1]!)) {
			const m = /^(\w+)\s*:/.exec(source.slice(i));
			if (m) keys.set(m[1]!, i);
			i += (m?.[1] ?? /^\w*/.exec(source.slice(i))![0]).length - 1;
		}
	}
	return keys;
}

/** Reads the App at `root`. */
export function readAppIndex(root: string): AppIndex {
	const api = new Map<string, ApiEntry>();
	const classes = new Map<string, ClassEntry>();
	for (const file of sources(path.join(root, "modules"))) {
		const source = read(file) ?? "";
		const handlers =
			path.basename(file) === "api.ts"
				? handlerKeys(path.join(path.dirname(file), "api.server.ts"))
				: null;
		for (const m of source.matchAll(API)) {
			const name = m[1]!;
			const offset = m.index! + m[0].indexOf(name);
			const handler = handlers?.get(name);
			api.set(name, {
				name,
				kind: m[2] as ApiEntry["kind"],
				declared: { file, offset },
				handler:
					handler === undefined
						? undefined
						: { file: path.join(path.dirname(file), "api.server.ts"), offset: handler },
			});
		}
		for (const m of source.matchAll(CLASS))
			classes.set(m[1]!, {
				name: m[1]!,
				kind: m[2] as ClassEntry["kind"],
				declared: { file, offset: m.index! + m[0].indexOf(m[1]!, "export class".length) },
			});
	}
	return { pages: readPages(root), api, classes };
}

/** The Page whose path matches `href`: `/s/globex` matches `/s/:shop`. */
export function pageForHref(pages: readonly PageEntry[], href: string): PageEntry | undefined {
	const clean = href.replace(/[?#].*$/, "").replace(/(.)\/$/, "$1");
	const segments = (p: string) => p.split("/").filter(Boolean);
	const want = segments(clean);
	const scored = pages
		.map((page) => {
			const have = segments(page.path);
			if (have.length !== want.length) return null;
			let score = 0;
			for (let i = 0; i < have.length; i++) {
				if (have[i]!.startsWith(":")) continue;
				if (have[i] !== want[i]) return null;
				score++;
			}
			return { page, score };
		})
		.filter((s): s is { page: PageEntry; score: number } => !!s)
		.sort((a, b) => b.score - a.score);
	return scored[0]?.page;
}
