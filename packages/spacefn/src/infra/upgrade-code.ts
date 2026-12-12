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
	"spacefn/cloudflare": { App: "spacefn" },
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
	"spacefn/infra": "spacefn/cloudflare",
};

/**
 * Members renamed in 0.22, rewritten where they are called. A tag renamed with
 * its error is rewritten where it is caught, as `catchTag` names it in a string.
 */
const MEMBERS: readonly (readonly [RegExp, string])[] = [
	[/\bConsole\.command\(/g, "Console.make("],
	[/\bForm\.of\(/g, "Form.make("],
	[/\bEvent\.topic\(/g, "Live.event("],
	[/\bNotification\.topic\(/g, "Live.notifications("],
	[/(["'])RateLimiterError\1/g, "$1RateLimitStoreError$1"],
];

/**
 * Functions that became members of a namespace in 0.22, for each path they left:
 * the import names the namespace, and each use names the member.
 */
const MEMBERS_OF: Readonly<Record<string, Readonly<Record<string, readonly [string, string]>>>> = {
	spacefn: {
		app: ["App", "entry"],
		cors: ["Middleware", "cors"],
		csrf: ["Middleware", "csrf"],
		middleware: ["Middleware", "make"],
		staticFiles: ["Middleware", "staticFiles"],
		errorPage: ["Middleware", "errorPage"],
		authenticated: ["Middleware", "authenticated"],
		oauthProvider: ["OAuth", "provider"],
		clientAddress: ["Input", "clientAddress"],
		clientNetwork: ["Input", "clientNetwork"],
		base32Encode: ["Totp", "base32Encode"],
		base32Decode: ["Totp", "base32Decode"],
	},
};

/** Services `App.entry` adds itself since 0.22: their imports and their entries in `services` go. */
const DROPPED: Readonly<Record<string, readonly string[]>> = {
	spacefn: ["resources", "telemetry"],
	"spacefn/platform": ["platform"],
};

/** Calls left for a hand rewrite, with what to do: they can't be rewritten mechanically. */
const BY_HAND: readonly (readonly [RegExp, string])[] = [
	[
		/\bKv\.(?:get|set|delete)\(/,
		"declare the key with Kv.make(name, { key, value }), then call it",
	],
];

const PATH = /(["'])(spacefn\/(?:infra|ui\/(?:kit\.css|kit|html|client)))\1/g;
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

/** An identifier `name` used as itself: not a member, a key in a string, or part of a longer name. */
const use = (name: string) => new RegExp(`(?<![\\w$./'"\`-])${name}(?![\\w$/'"\`-])`, "g");

/** Marks an import left with no names, so it goes with its line break. */
const DROPPED_IMPORT = "__space_dropped_import__";

/** The source with `names` taken out of its imports from `path`, and the names it took. */
const without = (source: string, path: string, names: readonly string[]) => {
	const taken: string[] = [];
	const next = source.replace(
		IMPORT,
		(whole, typeOnly: string | undefined, list: string, quote, from, semi) => {
			if (from !== path) return whole;
			const specifiers = list
				.split(",")
				.map((s) => s.trim())
				.filter(Boolean);
			const kept = specifiers.filter((s) => !names.includes(nameOf(s)) || s.includes(" as "));
			if (kept.length === specifiers.length) return whole;
			taken.push(...specifiers.filter((s) => !kept.includes(s)).map(nameOf));
			return kept.length === 0
				? DROPPED_IMPORT
				: `import${typeOnly ?? ""} { ${kept.join(", ")} } from ${quote}${from}${quote}${semi}`;
		},
	);
	return { source: next.replace(new RegExp(`${DROPPED_IMPORT}\\r?\\n?`, "g"), ""), taken };
};

/** The source importing `names` from `path`, beside its other imports from there. */
const withImport = (source: string, path: string, names: readonly string[]) => {
	const imported = new Set<string>();
	for (const [, typeOnly, list, , from] of source.matchAll(IMPORT))
		if (from === path && !typeOnly) for (const s of list!.split(",")) imported.add(nameOf(s));
	const missing = names.filter((name) => !imported.has(name));
	if (missing.length === 0) return source;
	let added = false;
	const next = source.replace(
		IMPORT,
		(whole, typeOnly: string | undefined, list: string, quote, from, semi) => {
			if (added || from !== path || typeOnly) return whole;
			added = true;
			const specifiers = list
				.split(",")
				.map((s) => s.trim())
				.filter(Boolean);
			return `import { ${[...missing, ...specifiers].join(", ")} } from ${quote}${from}${quote}${semi}`;
		},
	);
	return added ? next : `import { ${missing.join(", ")} } from "${path}";\n${source}`;
};

/** Functions imported bare from a path now called through their namespace, and the dropped services gone. */
const namespaced = (source: string): string => {
	let code = source;
	for (const [path, members] of Object.entries(MEMBERS_OF)) {
		const out = without(code, path, Object.keys(members));
		code = out.source;
		for (const name of out.taken) code = code.replace(use(name), members[name]!.join("."));
		const namespaces = [...new Set(out.taken.map((name) => members[name]![0]))];
		if (namespaces.length > 0) code = withImport(code, path, namespaces);
	}
	for (const [path, names] of Object.entries(DROPPED)) {
		const out = without(code, path, names);
		code = out.source;
		for (const name of out.taken)
			code = code.replace(
				new RegExp(`(?:[ \\t]*//[^\\n]*\\n)*[ \\t]*${name}\\([^()]*\\),?[ \\t]*\\n?`, "g"),
				"",
			);
	}
	if (code !== source)
		code = code.replace(/(?:[ \t]*\/\/[^\n]*\n)*[ \t]*services:\s*\[\s*\],?[ \t]*\n?/g, "");
	return /\bLive\.(?:event|notifications)\(/.test(code)
		? withImport(code, "spacefn/ui", ["Live"])
		: code;
};

/** Each line of `source` that needs a hand rewrite, with what to do. */
export const leftByHand = (source: string): readonly { line: number; todo: string }[] =>
	source
		.split("\n")
		.flatMap((text, i) =>
			BY_HAND.filter(([pattern]) => pattern.test(text)).map(([, todo]) => ({ line: i + 1, todo })),
		);

/** The source with its spacefn imports moved to where each name is now. */
export const migrateSource = (source: string): string => namespaced(moved(source));

const moved = (source: string): string =>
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

/**
 * `space upgrade:code`: rewrites the app's files under `root`, giving the paths it
 * changed and each call it leaves for a hand rewrite.
 */
export const migrate = async (
	root: string,
): Promise<{ readonly changed: readonly string[]; readonly byHand: readonly string[] }> => {
	const changed: string[] = [];
	const byHand: string[] = [];
	for (const file of (await codeFiles(root)).sort()) {
		const source = await readFile(file, "utf8");
		const next = migrateSource(source);
		for (const { line, todo } of leftByHand(next))
			byHand.push(`${relative(root, file)}:${line}: ${todo}`);
		if (next === source) continue;
		await writeFile(file, next);
		changed.push(relative(root, file));
	}
	return { changed, byHand };
};
