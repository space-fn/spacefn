// space upgrade:code: rewrites the app's code for what a spacefn release moved.
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";

/** What moved from "spacefn" to "spacefn/datastar" in 0.12. */
const MOVED = new Set([
	"action",
	"actionUrl",
	"page",
	"Datastar",
	"js",
	"Action",
	"ActionMethod",
	"ActionContext",
	"ActionError",
	"Issue",
	"Page",
	"PageContext",
	"PageDefinition",
	"DatastarEvent",
	"PatchElementsOptions",
	"PatchMode",
	"WatchOutput",
]);

/** In both: they go along with the moved names, so a page file imports from one place. */
const SHARED = new Set(["html", "raw", "once", "escapeHtml", "Html", "HtmlValue", "redirect"]);

const IMPORT = /import(\s+type)?\s*\{([^}]*)\}\s*from\s*(["'])spacefn\3(;?)/g;

const nameOf = (specifier: string) =>
	specifier
		.replace(/^type\s+/, "")
		.split(/\s+as\s+/)[0]!
		.trim();

/** The source with its moved `spacefn` imports split off to `spacefn/datastar`. */
export const migrateSource = (source: string): string =>
	source.replace(IMPORT, (whole, typeOnly: string | undefined, list: string, quote, semi) => {
		const specifiers = list
			.split(",")
			.map((specifier) => specifier.trim())
			.filter(Boolean);
		if (!specifiers.some((specifier) => MOVED.has(nameOf(specifier)))) return whole;
		const moves = (specifier: string) =>
			MOVED.has(nameOf(specifier)) || SHARED.has(nameOf(specifier));
		const statement = (names: readonly string[], from: string) =>
			`import${typeOnly ?? ""} { ${names.join(", ")} } from ${quote}${from}${quote}${semi}`;
		const kept = specifiers.filter((specifier) => !moves(specifier));
		const moved = statement(specifiers.filter(moves), "spacefn/datastar");
		return kept.length === 0 ? moved : `${statement(kept, "spacefn")}\n${moved}`;
	});

const SKIPPED = new Set(["node_modules", ".space", "dist", ".git", ".alchemy"]);
const CODE = /\.(m?[jt]sx?)$/;

const codeFiles = async (dir: string): Promise<string[]> => {
	const entries = await readdir(dir, { withFileTypes: true });
	const nested = await Promise.all(
		entries.map(async (entry): Promise<string[]> => {
			const path = join(dir, entry.name);
			if (entry.isDirectory()) return SKIPPED.has(entry.name) ? [] : codeFiles(path);
			return CODE.test(entry.name) ? [path] : [];
		}),
	);
	return nested.flat();
};

/** `space upgrade:code`: rewrites the app's files under `root`, giving the paths it changed. */
export const migrate = async (root: string): Promise<readonly string[]> => {
	const changed: string[] = [];
	for (const file of await codeFiles(root)) {
		const source = await readFile(file, "utf8");
		const next = migrateSource(source);
		if (next === source) continue;
		await writeFile(file, next);
		changed.push(relative(root, file));
	}
	return changed.sort();
};
