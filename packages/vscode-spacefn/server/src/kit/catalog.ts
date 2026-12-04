/**
 * What the Kit offers, read from the App's own `spacefn/ui/kit.css` (ADR 0014): its `ui-*`
 * classes with their `data-variant` and `data-size` values, and its theme tokens. Nothing here
 * is hardcoded, so the editor follows whichever spacefn version the App installed.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";

export interface KitClass {
	/** `ui-button`. */
	name: string;
	variants: string[];
	sizes: string[];
	/** From the JSDoc of the component's builder, such as `buttonNode`. */
	description?: string;
}

export interface Token {
	name: string;
	value: string;
	/** Where it was set: `Kit` or the App's `theme.css` path. */
	source: string;
}

export interface KitCatalog {
	classes: Map<string, KitClass>;
	tokens: Map<string, Token>;
}

const stripComments = (css: string) =>
	css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));

/** Splits at top-level commas, leaving those inside `()` or `[]` alone. */
function splitList(selector: string): string[] {
	const out: string[] = [];
	let depth = 0;
	let start = 0;
	for (let i = 0; i < selector.length; i++) {
		const ch = selector[i];
		if (ch === "(" || ch === "[") depth++;
		else if (ch === ")" || ch === "]") depth--;
		else if (ch === "," && depth === 0) {
			out.push(selector.slice(start, i).trim());
			start = i + 1;
		}
	}
	out.push(selector.slice(start).trim());
	return out.filter(Boolean);
}

/** The compound selectors of a complex one: `& > .ui-x[a]` → `["&", ".ui-x[a]"]`. */
const compounds = (selector: string) => selector.split(/\s*[>+~]\s*|\s+/).filter(Boolean);

const UI_CLASS = /\.(ui-[a-z0-9-]+)/g;
const KIT_ATTR = /\[data-(variant|size)\s*=\s*["']?([\w-]+)["']?\s*\]/g;

/** The classes, variants, sizes and `:root` tokens one stylesheet declares. */
export function parseKitCss(css: string): {
	classes: Map<string, { variants: Set<string>; sizes: Set<string> }>;
	tokens: Map<string, string>;
} {
	const classes = new Map<string, { variants: Set<string>; sizes: Set<string> }>();
	const tokens = new Map<string, string>();
	const classOf = (name: string) => {
		let entry = classes.get(name);
		if (!entry) classes.set(name, (entry = { variants: new Set(), sizes: new Set() }));
		return entry;
	};
	const stack: { owner?: string; root: boolean }[] = [];
	const text = stripComments(css);
	let buffer = "";

	for (const ch of text) {
		if (ch === "{") {
			const prelude = buffer.trim();
			buffer = "";
			const parent = stack[stack.length - 1];
			if (prelude.startsWith("@")) {
				stack.push({ owner: parent?.owner, root: parent?.root ?? false });
				continue;
			}
			let owner: string | undefined;
			splitList(prelude).forEach((selector, i) => {
				for (const m of selector.matchAll(UI_CLASS)) classOf(m[1]!);
				const parts = compounds(selector);
				for (const part of parts) {
					const target =
						part.match(/\.(ui-[a-z0-9-]+)/)?.[1] ??
						(part.startsWith("&") ? parent?.owner : undefined);
					if (!target) continue;
					for (const m of part.matchAll(KIT_ATTR))
						classOf(target)[m[1] === "variant" ? "variants" : "sizes"].add(m[2]!);
				}
				if (i === 0) {
					const last = parts[parts.length - 1] ?? "";
					owner =
						last.match(/\.(ui-[a-z0-9-]+)/)?.[1] ??
						(last.startsWith("&") ? parent?.owner : undefined);
				}
			});
			stack.push({ owner, root: /(^|[\s,]):root\b/.test(prelude) || (parent?.root ?? false) });
		} else if (ch === "}" || ch === ";") {
			if (stack[stack.length - 1]?.root) {
				const m = /^\s*(--[\w-]+)\s*:\s*([\s\S]+?)\s*$/.exec(buffer);
				if (m) tokens.set(m[1]!, m[2]!.replace(/\s+/g, " "));
			}
			buffer = "";
			if (ch === "}") stack.pop();
		} else {
			buffer += ch;
		}
	}
	return { classes, tokens };
}

/** Reads `file` and the files its relative `@import`s pull in, in order. */
export function readWithImports(file: string, seen = new Set<string>()): string[] {
	if (seen.has(file)) return [];
	seen.add(file);
	let css: string;
	try {
		css = readFileSync(file, "utf8");
	} catch {
		return [];
	}
	const out: string[] = [];
	for (const m of stripComments(css).matchAll(/@import\s+(?:url\()?\s*["'](\.{1,2}\/[^"']+)["']/g))
		out.push(...readWithImports(path.resolve(path.dirname(file), m[1]!), seen));
	out.push(css);
	return out;
}

const camel = (name: string) => name.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());

/** `{ button: "A button." }`, from each `/** … *\/ export const buttonNode` under `dir`. */
export function builderDocs(dir: string): Map<string, string> {
	const docs = new Map<string, string>();
	const walk = (d: string, depth: number) => {
		let entries: string[];
		try {
			entries = readdirSync(d);
		} catch {
			return;
		}
		for (const entry of entries) {
			const full = path.join(d, entry);
			if (depth < 4 && statSync(full).isDirectory()) walk(full, depth + 1);
			else if (/\.(d\.)?m?ts$/.test(entry) && !entry.includes(".test.")) {
				const source = readFileSync(full, "utf8");
				const re =
					/\/\*\*((?:[^*]|\*(?!\/))*)\*\/\s*export\s+(?:declare\s+)?(?:const|function)\s+(\w+)Node\b/g;
				for (const m of source.matchAll(re)) {
					const text = m[1]!
						.split("\n")
						.map((line) => line.replace(/^\s*\*\s?/, "").trim())
						.filter((line) => line && !line.startsWith("@"))
						.join(" ");
					if (!docs.has(m[2]!)) docs.set(m[2]!, text);
				}
			}
		}
	};
	walk(dir, 0);
	return docs;
}

/** Builds the catalog from a `kit.css`. */
export function loadKit(kitCss: string): KitCatalog {
	const classes = new Map<string, KitClass>();
	const tokens = new Map<string, Token>();
	for (const css of readWithImports(kitCss)) {
		const parsed = parseKitCss(css);
		for (const [name, { variants, sizes }] of parsed.classes) {
			const entry = classes.get(name) ?? { name, variants: [], sizes: [] };
			entry.variants = [...new Set([...entry.variants, ...variants])];
			entry.sizes = [...new Set([...entry.sizes, ...sizes])];
			classes.set(name, entry);
		}
		for (const [name, value] of parsed.tokens) tokens.set(name, { name, value, source: "Kit" });
	}
	const docs = builderDocs(path.dirname(kitCss));
	for (const entry of classes.values()) {
		const description = docs.get(camel(entry.name.slice("ui-".length)));
		if (description) entry.description = description;
	}
	return { classes, tokens };
}

/** Where `spacefn/ui/kit.css` resolves from `appRoot`, if spacefn is installed there. */
export function resolveKitCss(appRoot: string): string | null {
	try {
		return createRequire(path.join(appRoot, "package.json")).resolve("spacefn/ui/kit.css");
	} catch {
		// Older resolvers ignore a CSS export; look in node_modules ourselves.
	}
	for (let dir = appRoot; ; dir = path.dirname(dir)) {
		for (const sub of ["dist/kit/kit.css", "src/kit/kit.css"]) {
			const file = path.join(dir, "node_modules/spacefn", sub);
			if (existsSync(file)) return file;
		}
		if (dir === path.dirname(dir)) return null;
	}
}

/** Every `theme.css` an App owns, outside `node_modules` and generated folders. */
export function themeFiles(appRoot: string): string[] {
	const out: string[] = [];
	const walk = (dir: string, depth: number) => {
		let entries: import("node:fs").Dirent[];
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (entry.name.startsWith(".") || entry.name === "node_modules" || entry.name === "dist")
				continue;
			const full = path.join(dir, entry.name);
			if (entry.isDirectory() && depth < 4) walk(full, depth + 1);
			else if (entry.name === "theme.css") out.push(full);
		}
	};
	walk(appRoot, 0);
	return out.sort();
}

/** The App's tokens over the Kit's: the Kit's defaults, then each `theme.css`. */
export function withTheme(kit: KitCatalog, appRoot: string): KitCatalog {
	const tokens = new Map(kit.tokens);
	for (const file of themeFiles(appRoot)) {
		let css: string;
		try {
			css = readFileSync(file, "utf8");
		} catch {
			continue;
		}
		const source = path.relative(appRoot, file);
		for (const [name, value] of parseKitCss(css).tokens) tokens.set(name, { name, value, source });
	}
	return { classes: kit.classes, tokens };
}

/** Catalogs per App, rebuilt after `forget()` (a `*.css` file changed). */
export function kitCache(findRoot: (filePath: string) => string | null) {
	const kits = new Map<string, KitCatalog>();
	const apps = new Map<string, KitCatalog | null>();
	return {
		forget() {
			kits.clear();
			apps.clear();
		},
		/** The catalog for the App holding `filePath`, or null outside one or without spacefn. */
		get(filePath: string): KitCatalog | null {
			const root = findRoot(filePath);
			if (!root) return null;
			if (apps.has(root)) return apps.get(root)!;
			const kitCss = resolveKitCss(root);
			let kit: KitCatalog | null = null;
			if (kitCss) {
				let base = kits.get(kitCss);
				if (!base) kits.set(kitCss, (base = loadKit(kitCss)));
				kit = withTheme(base, root);
			}
			apps.set(root, kit);
			return kit;
		},
	};
}
