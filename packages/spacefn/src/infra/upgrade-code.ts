// space upgrade:code: rewrites the app's code for what spacefn releases moved.
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";

const HTML = ["html", "raw", "once", "escapeHtml", "js", "Html", "HtmlValue", "TrustedHtml"];

const ERRORS = [
	"BadRequest",
	"Conflict",
	"Forbidden",
	"NotFound",
	"PayloadTooLarge",
	"ServiceUnavailable",
	"TooManyRequests",
	"Unauthorized",
	"UnsupportedMediaType",
	"HttpError",
	"httpStatus",
	"isHttpError",
];

/** Moved to `spacefn/ui` in 0.22: what pages and their Queries use. */
const UI = [
	"Paginated",
	"Channel",
	"Role",
	"Locale",
	"Translation",
	"KeyOf",
	"LocaleName",
	"LocaleSource",
	"Translate",
	"TranslationRegistry",
];

/** Moved to `spacefn/datastar` in 0.12. */
const DATASTAR = [
	"action",
	"actionUrl",
	"page",
	"Datastar",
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
];

const to = (path: string, names: readonly string[]) =>
	Object.fromEntries(names.map((name) => [name, path]));

/** For each import path: the names that left it, and where each went. */
const MOVES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
	spacefn: {
		...to("spacefn/datastar", DATASTAR),
		...to("spacefn/html", HTML),
		...to("spacefn/errors", ERRORS),
		...to("spacefn/ui", UI),
	},
	"spacefn/datastar": { ...to("spacefn/html", HTML), redirect: "spacefn" },
	"spacefn/ui": to("spacefn/errors", ERRORS),
};

/** Names renamed where they stayed: the import keeps the old name as an alias. */
const RENAMES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
	"spacefn/kit/client": { toast: "showToast" },
	spacefn: { BlobObject: "Blob", RateLimiterError: "RateLimitStoreError" },
};

/** Import paths renamed in 0.22. */
const PATHS: Readonly<Record<string, string>> = {
	"spacefn/ui/kit": "spacefn/kit",
	"spacefn/ui/kit.css": "spacefn/kit.css",
	"spacefn/ui/html": "spacefn/kit/html",
	"spacefn/ui/client": "spacefn/kit/client",
};

/**
 * Members renamed in 0.22, rewritten where they are called. The rest of the
 * 0.22 entry changes (`App.entry`, `Middleware.*`) are in the CHANGELOG.
 */
const MEMBERS: readonly (readonly [RegExp, string])[] = [
	[/\bConsole\.command\(/g, "Console.make("],
	[/\bForm\.of\(/g, "Form.make("],
];

const PATH = /(["'])(spacefn\/ui\/(?:kit\.css|kit|html|client))\1/g;
const IMPORT = /import(\s+type)?\s*\{([^}]*)\}\s*from\s*(["'])(spacefn(?:\/[\w./-]+)?)\3(;?)/g;

const nameOf = (specifier: string) =>
	specifier
		.replace(/^type\s+/, "")
		.split(/\s+as\s+/)[0]!
		.trim();

/** `toast` becomes `showToast as toast`, so the code that calls it stays as it is. */
const renamed = (specifier: string, renames: Readonly<Record<string, string>>) => {
	const next = renames[nameOf(specifier)];
	if (next === undefined) return specifier;
	const alias = specifier.includes(" as ") ? "" : ` as ${nameOf(specifier)}`;
	return specifier.replace(nameOf(specifier), next) + alias;
};

/** The source with its spacefn imports moved to where each name is now. */
export const migrateSource = (source: string): string =>
	MEMBERS.reduce((code, [from, to]) => code.replace(from, to), source)
		.replace(PATH, (_, quote: string, path: string) => `${quote}${PATHS[path]}${quote}`)
		.replace(IMPORT, (whole, typeOnly: string | undefined, list: string, quote, from, semi) => {
			const moves = MOVES[from] ?? {};
			const renames = RENAMES[from] ?? {};
			const specifiers = list
				.split(",")
				.map((specifier) => specifier.trim())
				.filter(Boolean);
			if (
				!specifiers.some((s) => moves[nameOf(s)] !== undefined || renames[nameOf(s)] !== undefined)
			)
				return whole;
			const groups = new Map<string, string[]>([[from, []]]);
			for (const specifier of specifiers) {
				const path = moves[nameOf(specifier)] ?? from;
				groups.set(path, [...(groups.get(path) ?? []), renamed(specifier, renames)]);
			}
			return [...groups]
				.filter(([, names]) => names.length > 0)
				.map(
					([path, names]) =>
						`import${typeOnly ?? ""} { ${names.join(", ")} } from ${quote}${path}${quote}${semi}`,
				)
				.join("\n");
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
