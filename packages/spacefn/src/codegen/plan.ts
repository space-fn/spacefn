import { Effect } from "effect";

import type { AppConfig, ObserveConfig, StackConfig, UsedResource } from "../app-config.ts";
import type { PlatformName } from "../apps.ts";
import { RESERVED_QUERY_NAMES, type DbOpen, type MigrateOn } from "../db/database.ts";
import type { MigrationScript } from "../db/migrate.ts";
import type { DatabaseInfo, DbDialect, DbDriver } from "../db/resource.ts";
import { SpaceError } from "../errors.ts";
import type { ErrorPageStatus } from "../manifest.ts";
import type { AnalyzedQuery } from "../sql/index.ts";
import { compileScript, replay, type SchemaSnapshot } from "../sql/schema/index.ts";
import { bindingName, pascalName, stackName, unitName } from "./names.ts";
import { planLang, type PlannedLang } from "./plan-lang.ts";
import {
	CODE_FILE,
	compareRoutePaths,
	isTestFile,
	parseRoutePath,
	type Mode,
	type RoutePath,
} from "./route-path.ts";
import type { AppTree } from "./scan-app.ts";

export interface PlannedRoute extends RoutePath {
	/** Path from the app root, e.g. `app/routes/users/[id].ts`. */
	readonly file: string;
}

/** An Effect UI page: a file in `app/routes/` that imports `effect/ui`. Its default export is a component. */
export interface PlannedUiPage extends PlannedRoute {
	/** Its case in the generated `AppRoute` union, from its path: `users/[id].ts` is `UsersId`. */
	readonly tag: string;
	/** The query string's params its `Page.search(...)` names, in order. */
	readonly search: readonly string[];
	/** The Namespaces its `Translation.load(...)` names, in order. */
	readonly namespaces: readonly string[];
}

/** A `*.server.ts` file and the shared file beside it whose Query and Command services it implements. */
export interface PlannedApi {
	/** E.g. `modules/todos/api.ts`: imported on the server and in the browser. */
	readonly shared: string;
	/** E.g. `modules/todos/api.server.ts`: imported on the server only. */
	readonly server: string;
}

export interface PlannedMiddleware {
	/** The folder it covers, e.g. `app/routes/admin`. */
	readonly folder: string;
	readonly file: string;
}

/** An Error page: `_404.ts`, `_500.ts` or `_503.ts` directly in `app/routes/`. */
export interface PlannedErrorPage {
	readonly status: ErrorPageStatus;
	readonly file: string;
}

export interface PlannedUnit {
	readonly name: string;
	readonly file: string;
	/** Runtime binding, e.g. `QUEUE_EMAILS`. */
	readonly binding: string;
}

export interface PlannedClass extends PlannedUnit {
	/** Exported class name, e.g. `ChatRoom`. */
	readonly className: string;
}

export interface PlannedDb {
	readonly name: string;
	readonly driver: DbDriver;
	readonly migrateOn: MigrateOn;
	/** `startup`: `resources(manifest)` opens it. `manual`: the app opens it, with `<Name>Db.layer(...)`. */
	readonly open: DbOpen;
	readonly binding: string;
	/** Each migration compiled for the database's dialect. */
	readonly migrations: readonly MigrationScript[];
	/** The schema the migrations leave, which Models are checked against. */
	readonly snapshot: SchemaSnapshot;
	readonly queries: readonly AnalyzedQuery[];
}

/** Everything codegen needs for one App, checked. Rendering it cannot fail. */
export interface AppPlan {
	readonly platform: PlatformName;
	/** The App's name, from `App.make`. */
	readonly name: string;
	/** The Stack's name, from `Stack.make`. */
	readonly stack: string;
	/** The App's folder, e.g. `app` or `app/admin`. */
	readonly dir: string;
	/** Its folder in `.space/`: `""` for a Stack of one App, else its name. */
	readonly out: string;
	/** Its entry module, from the app root: `<dir>/entry.ts`, or Observe's. */
	readonly entry: string;
	/** Set on the Observe App. */
	readonly observe?: ObserveConfig;
	readonly mode: Mode;
	/** The app's own code folders beside `app/`, from `package.json` `imports`. */
	readonly folders: readonly string[];
	/** The Resources it lists in `uses`, and where `infra/` exports them. */
	readonly resources: readonly UsedResource[];
	/** The files of its modules that declare a Mailable or a Notification naming a queue. */
	readonly queued: readonly string[];
	/** Files in `<dir>/routes/` served on the server (routes and Datastar pages), most specific first. */
	readonly routes: readonly PlannedRoute[];
	/** Effect UI pages in `app/routes/`, most specific first: one app, rendered on the server and hydrated. */
	readonly ui: readonly PlannedUiPage[];
	/** Whether `app/head.ts` gives the Effect UI pages a shared head. */
	readonly head: boolean;
	/** The `*.server.ts` files in the code folders, each with its shared file. */
	readonly api: readonly PlannedApi[];
	/** `_middleware.ts` files in `app/routes/`, outer folders first. */
	readonly middleware: readonly PlannedMiddleware[];
	/** The Error pages directly in `app/routes/`. */
	readonly errorPages: readonly PlannedErrorPage[];
	readonly durableObjects: readonly PlannedClass[];
	readonly workflows: readonly PlannedClass[];
	/** Entry files in `<dir>/assets/` (scripts and stylesheets). */
	readonly assets: readonly string[];
	/** The databases it lists in `uses`. */
	readonly db: readonly PlannedDb[];
	/** Its Lang files, when it has any. */
	readonly lang?: PlannedLang;
	/** The Event tags the project declares, sorted: `Register["events"]`. */
	readonly events: readonly string[];
	/** The folders of `modules/`, sorted: `Register["modules"]`, which `App.make({ modules })` picks from. */
	readonly modules: readonly string[];
}

const fail = (code: string, message: string, hint: string, file?: string) =>
	Effect.fail(new SpaceError({ code, message, hint, ...(file ? { file } : {}) }));

/** Code files that are units: not private (`_x.ts`), not tests, not type declarations. */
const unitFiles = (files: readonly string[]) =>
	files.filter(
		(file) =>
			CODE_FILE.test(file) && !file.startsWith("_") && !file.endsWith(".d.ts") && !isTestFile(file),
	);

/** `/users/:id` and `/users/:userId` match the same requests. */
const shape = (path: string) => path.replace(/:[^/]+/g, ":");

const planRoutes = Effect.fnUntraced(function* (tree: AppTree, dir: string, mode: Mode) {
	const routes: PlannedRoute[] = [];
	const byShape = new Map<string, PlannedRoute>();
	for (const file of tree.routes) {
		const parsed = yield* parseRoutePath(file).pipe(
			Effect.mapError(
				(error) =>
					new SpaceError({
						code: error.code,
						message: error.message,
						...(error.hint ? { hint: error.hint } : {}),
						file: `${dir}/routes/${file}`,
					}),
			),
		);
		if (!parsed || (parsed.mode && parsed.mode !== mode)) continue;
		const route: PlannedRoute = { ...parsed, file: `${dir}/routes/${file}` };
		const existing = byShape.get(shape(route.path));
		if (existing)
			return yield* fail(
				"ROUTE_DUP",
				`${existing.file} and ${route.file} both serve ${route.path}`,
				"Rename or move one of them.",
				route.file,
			);
		byShape.set(shape(route.path), route);
		routes.push(route);
	}
	return routes.sort(compareRoutePaths);
});

/** Where a page's `.search({ ... })` record starts: its `{`. */
const SEARCH_CALL = /\.search\(\s*\{/;

const CLOSING: Readonly<Record<string, string>> = { "{": "}", "(": ")", "[": "]" };

/**
 * The search params a page's source names with `.search({ q: ..., page: ... })`:
 * the record's own keys, read by matching brackets, so a key's Schema may
 * span lines or hold records of its own.
 */
export const searchNames = (source: string): string[] => {
	const call = SEARCH_CALL.exec(source);
	if (!call) return [];
	const names: string[] = [];
	const open: string[] = [];
	let expectKey = true;
	for (let i = call.index + call[0].length - 1; i < source.length; i++) {
		const char = source[i]!;
		if (char === "/" && (source[i + 1] === "/" || source[i + 1] === "*")) {
			const end = source[i + 1] === "/" ? source.indexOf("\n", i) : source.indexOf("*/", i) + 1;
			if (end <= 0) break;
			i = end;
		} else if (char === '"' || char === "'" || char === "`") {
			const end = source.indexOf(char, i + 1);
			if (end < 0) break;
			const text = source.slice(i + 1, end);
			if (open.length === 1 && expectKey && /^\s*:/.test(source.slice(end + 1))) names.push(text);
			expectKey = false;
			i = end;
		} else if (char in CLOSING) {
			open.push(CLOSING[char]!);
			expectKey = open.length === 1;
		} else if (char === open.at(-1)) {
			open.pop();
			if (open.length === 0) break;
		} else if (open.length === 1 && char === ",") expectKey = true;
		else if (open.length === 1 && expectKey && /[A-Za-z_$]/.test(char)) {
			const key = /^[A-Za-z_$][\w$]*/.exec(source.slice(i))![0];
			if (/^\s*[:,}]/.test(source.slice(i + key.length))) names.push(key);
			expectKey = false;
			i += key.length - 1;
		}
	}
	return [...new Set(names)];
};

/** `Translation.load("cart", "checkout")`: the string literals a page's `Translation.load` call names. */
const LOAD_CALL = /\bTranslation\.load\(\s*((?:(["'])[a-z][a-z0-9-]*\2\s*,?\s*)*)\)/;

/** The Namespaces a page's source names with `Translation.load(...)`. */
export const langNamespaces = (source: string): string[] => {
	const list = LOAD_CALL.exec(source)?.[1] ?? "";
	return [...new Set([...list.matchAll(/["']([a-z][a-z0-9-]*)["']/g)].map((m) => m[1]!))];
};

/** A file that imports Effect UI or `spacefn/ui` (where `Page` is) is a page of the app's Effect UI app. */
const UI_IMPORT = /\bfrom\s*["'](?:effect|spacefn)\/ui(?:\/[^"']*)?["']/;

const pascal = (text: string) =>
	text
		.split(/[^A-Za-z0-9]+/)
		.filter(Boolean)
		.map((part) => part.charAt(0).toUpperCase() + part.slice(1))
		.join("");

/** `users/[id].ts` gives `UsersId`, `index.ts` gives `Index`, `(shop)/cart/index.ts` gives `Cart`. */
export const uiTag = (file: string, dir = "app"): string => {
	const segments = (file.startsWith(`${dir}/routes/`) ? file.slice(`${dir}/routes/`.length) : file)
		.replace(CODE_FILE, "")
		.replace(/\.(dev|prod)$/, "")
		.split("/")
		.filter((segment) => !/^\(.+\)$/.test(segment));
	if (segments.at(-1) === "index") segments.pop();
	const tag = segments.map(pascal).join("");
	return tag === "" ? "Index" : /^[0-9]/.test(tag) ? `Page${tag}` : tag;
};

/** Splits the routes into server routes and Effect UI pages, by what each file imports. */
const planUi = Effect.fnUntraced(function* (
	tree: AppTree,
	dir: string,
	routes: readonly PlannedRoute[],
) {
	const server: PlannedRoute[] = [];
	const ui: PlannedUiPage[] = [];
	const byTag = new Map<string, PlannedUiPage>();
	for (const route of routes) {
		const source = tree.routeSources[route.file.slice(`${dir}/routes/`.length)] ?? "";
		if (!UI_IMPORT.test(source)) {
			server.push(route);
			continue;
		}
		const page = {
			...route,
			tag: uiTag(route.file, dir),
			search: searchNames(source),
			namespaces: langNamespaces(source),
		};
		const existing = byTag.get(page.tag);
		if (existing)
			return yield* fail(
				"UI_TAG_DUP",
				`${existing.file} and ${page.file} both name the route ${page.tag}`,
				"Rename one of them: a page's route name comes from its path.",
				page.file,
			);
		byTag.set(page.tag, page);
		ui.push(page);
	}
	return { server, ui };
});

const SERVER_FILE = /^(.*)\.server\.(tsx?)$/;

const MODULE_FILE = /^modules\/([^/]+)\//;

/** The folders of `modules/` that hold code, sorted. */
const moduleNames = (files: readonly string[]) =>
	[...new Set(files.flatMap((file) => MODULE_FILE.exec(file)?.[1] ?? []))].sort();

/**
 * Pairs each `*.server.ts` file with the shared file beside it: `api.server.ts` with `api.ts`.
 * With `modules`, those in other folders of `modules/` are left out.
 */
const planApi = Effect.fnUntraced(function* (
	files: readonly string[],
	modules: readonly string[] | undefined,
) {
	const present = new Set(files);
	if (modules) {
		const found = moduleNames(files);
		const missing = modules.find((name) => !found.includes(name));
		if (missing !== undefined)
			return yield* fail(
				"APP_MODULE_MISSING",
				`App.make's modules lists ${missing}, which has no modules/${missing}/ folder`,
				`Pick from the folders of modules/: ${found.join(", ") || "(none)"}.`,
			);
	}
	const api: PlannedApi[] = [];
	for (const server of files) {
		const match = SERVER_FILE.exec(server);
		if (!match) continue;
		const module = MODULE_FILE.exec(server)?.[1];
		if (modules && module !== undefined && !modules.includes(module)) continue;
		const shared = [`${match[1]}.ts`, `${match[1]}.tsx`].find((file) => present.has(file));
		if (!shared)
			return yield* fail(
				"API_SHARED_MISSING",
				`${server} has no shared file beside it`,
				`Declare its Query and Command services in ${match[1]}.ts; ${server} implements them.`,
				server,
			);
		api.push({ shared, server });
	}
	return api;
});

const MIDDLEWARE_FILE = /^_middleware\.(?:[cm]?[jt]s|[jt]sx)$/;

/** Every `_middleware.ts` in `<dir>/routes/`, skipping private folders, outer folders first. */
const planMiddleware = (dir: string, files: readonly string[]): PlannedMiddleware[] =>
	files
		.map((file) => ({ file, segments: file.split("/") }))
		.filter(
			({ segments }) =>
				MIDDLEWARE_FILE.test(segments.at(-1)!) &&
				!segments.slice(0, -1).some((segment) => segment.startsWith("_")),
		)
		.sort((a, b) => a.segments.length - b.segments.length || a.file.localeCompare(b.file, "en"))
		.map(({ file, segments }) => ({
			folder: [`${dir}/routes`, ...segments.slice(0, -1)].join("/"),
			file: `${dir}/routes/${file}`,
		}));

const ERROR_PAGE_FILE = /^_(404|500|503)\.(?:[cm]?[jt]s|[jt]sx)$/;

/** `_404.ts`, `_500.ts` and `_503.ts` directly in `<dir>/routes/`; in a subfolder they are private files. */
const planErrorPages = (dir: string, files: readonly string[]): PlannedErrorPage[] =>
	files
		.flatMap((file) => {
			const match = ERROR_PAGE_FILE.exec(file);
			return match
				? [{ status: Number(match[1]) as ErrorPageStatus, file: `${dir}/routes/${file}` }]
				: [];
		})
		.sort((a, b) => a.status - b.status);

const planUnits = (dir: string, folder: string, files: readonly string[], prefix: string) =>
	Effect.forEach(unitFiles(files), (file) =>
		Effect.map(unitName(folder, file), (name) => ({
			name,
			file: `${dir}/${folder}/${file}`,
			binding: bindingName(prefix, name),
		})),
	);

const planClasses = (dir: string, folder: string, files: readonly string[], prefix: string) =>
	Effect.map(planUnits(dir, folder, files, prefix), (units) =>
		units.map((unit) => ({ ...unit, className: pascalName(unit.name) })),
	);

/** An entry's name for `assets(...)`: `app/assets/main.ts` → `main`. */
export const assetEntryName = (file: string): string =>
	file
		.split("/")
		.pop()!
		.replace(/\.[^.]+$/, "");

/**
 * The URLs a `<dir>/public/` file answers: its path, and for HTML what Cloudflare's
 * assets also serve it at (`about.html` at `/about`, `docs/index.html` at `/docs/`).
 */
const publicUrls = (file: string): string[] => {
	const url = `/${file}`;
	if (url.endsWith("/index.html"))
		return [url, url.slice(0, -"index.html".length), url.slice(0, -"/index.html".length) || "/"];
	if (url.endsWith(".html")) return [url, url.slice(0, -".html".length)];
	return [url];
};

/** Public files are served before the app, so one at a route's URL would hide the route. */
const checkPublic = Effect.fnUntraced(function* (
	tree: AppTree,
	dir: string,
	routes: readonly PlannedRoute[],
) {
	if (tree.rootPublic)
		return yield* fail(
			"PUBLIC_AT_ROOT",
			`public/ is at the app root, but each App serves its own ${dir}/public/`,
			`Move it: mv public ${dir}/public (with several Apps, give each App's folder the files it serves).`,
			"public",
		);
	const files = tree.public;
	const fixed = new Map<string, PlannedRoute>(
		routes.filter((route) => route.params.length === 0).map((route) => [route.path, route]),
	);
	for (const file of files)
		for (const url of publicUrls(file)) {
			const route = fixed.get(url);
			if (route)
				return yield* fail(
					"PUBLIC_SHADOWS_ROUTE",
					`${dir}/public/${file} is served at ${url}, before ${route.file} could answer`,
					"Rename or move one of them.",
					`${dir}/public/${file}`,
				);
		}
});

const planAssets = Effect.fnUntraced(function* (dir: string, files: readonly string[]) {
	const entries = files.filter(
		(file) =>
			(CODE_FILE.test(file) || file.endsWith(".css")) &&
			!file.startsWith("_") &&
			!file.endsWith(".d.ts") &&
			!isTestFile(file),
	);
	const seen = new Map<string, string>();
	for (const file of entries) {
		const base = file.replace(/\.[^.]+$/, "");
		const previous = seen.get(base);
		if (previous)
			return yield* fail(
				"ASSETS_DUP_ENTRY",
				`Entries ${previous} and ${file} share the name "${base}", so their bundles would collide`,
				"Rename one, or import the stylesheet from the script.",
				`${dir}/assets/${file}`,
			);
		seen.set(base, file);
	}
	return entries.map((file) => `${dir}/assets/${file}`);
});

/** Types a query file may name in `@column` / `@param`, with `?` for nullable. */
export const SQL_TYPE = /^(string|number|boolean|bytes|unknown)(\?)?$/;

const checkParamTypes = (db: AppTree["db"][number]) =>
	Effect.forEach(db.queries, (query) => {
		const bad = Object.entries(query.paramTypes).find(([, type]) => !SQL_TYPE.test(type));
		return bad
			? fail(
					"DB_PARAM_TYPE",
					`${query.name}: @param ${bad[0]} has unknown type "${bad[1]}"`,
					"Use string, number, boolean, bytes or unknown, with ? for nullable.",
					`database/${db.name}/queries`,
				)
			: Effect.void;
	});

/** A query (or its folder) named like a static of the database class would hide that static. */
const checkQueryNames = (db: AppTree["db"][number]) =>
	Effect.forEach(db.queries, (query) => {
		const top = query.name.split(".")[0]!;
		return RESERVED_QUERY_NAMES.includes(top)
			? fail(
					"DB_QUERY_RESERVED",
					`${query.name}: "${top}" is taken by the database class (${pascalName(db.name)}Db.${top})`,
					"Rename the query file or its folder.",
					`database/${db.name}/queries`,
				)
			: Effect.void;
	});

const CLOUDFLARE_ONLY_DRIVERS: ReadonlySet<DbDriver> = new Set(["d1", "durable-object"]);

/** The driver a database gets on a Platform when `Database.make` doesn't name one. */
export const defaultDriver = (platform: PlatformName, dialect: DbDialect = "sqlite"): DbDriver =>
	dialect === "postgres" ? "postgres" : platform === "cloudflare" ? "d1" : "libsql";

/** Every folder of `database/` is a database `infra/` declares. */
const checkDbFolders = (tree: AppTree, declared: readonly DatabaseInfo[]) =>
	Effect.forEach(tree.db, (db) =>
		Effect.gen(function* () {
			const name = yield* unitName("db", db.name);
			if (!declared.some((info) => info.name === name))
				return yield* fail(
					"DB_UNDECLARED",
					`database/${db.name}/ is not a database infra/ declares`,
					`Declare it: export const ${pascalName(name)} = Database.make("${name}") in infra/db.ts, and list it in the App's uses.`,
					`database/${db.name}`,
				);
			yield* checkParamTypes(db);
			yield* checkQueryNames(db);
		}),
	);

/** The databases the App lists, each with its folder of `database/`. */
const planDb = Effect.fnUntraced(function* (tree: AppTree, app: AppConfig) {
	const used = app.uses
		.map((resource) => resource.info)
		.filter((info): info is DatabaseInfo & typeof info => info.kind === "database");
	return yield* Effect.forEach(used, (info) =>
		Effect.gen(function* () {
			const folder = tree.db.find((db) => db.name === info.name);
			const driver = info.driver ?? defaultDriver(app.platform, info.dialect);
			if (app.platform !== "cloudflare" && CLOUDFLARE_ONLY_DRIVERS.has(driver))
				return yield* fail(
					"PLATFORM_UNSUPPORTED",
					`Database "${info.name}" uses the ${driver} driver, which only runs on Cloudflare`,
					`Use driver "libsql" in Database.make, or the Cloudflare Platform for App ${app.name}.`,
					"infra/db.ts",
				);
			return {
				name: info.name,
				driver,
				migrateOn: info.migrateOn,
				open: info.open,
				binding: info.binding,
				migrations: yield* Effect.forEach(folder?.migrations ?? [], (migration) =>
					Effect.try({
						try: () => ({
							id: migration.id,
							sql: compileScript(migration.ops, info.dialect),
							transaction: migration.transaction,
						}),
						catch: (cause) =>
							new SpaceError({
								code: "MIGRATION_UNSUPPORTED",
								message: `${migration.id}: ${(cause as Error).message}`,
								file: `database/${info.name}/migrations/${migration.id}.ts`,
							}),
					}),
				),
				snapshot: yield* Effect.try({
					try: () => replay(folder?.migrations ?? [], info.dialect),
					catch: (cause) =>
						new SpaceError({
							code: "MIGRATION_SCHEMA",
							message: (cause as Error).message,
							file: `database/${info.name}/migrations`,
						}),
				}),
				queries: folder?.queries ?? [],
			};
		}),
	);
});

/** Generated files must be ignored, or Vite and Tailwind watch Alchemy's state and loop. */
const IGNORES_SPACE = /^\/?\.space\/?$/m;

const checkGitignore = (tree: AppTree) =>
	tree.gitignore !== undefined && IGNORES_SPACE.test(tree.gitignore)
		? Effect.void
		: fail(
				"GITIGNORE_SPACE",
				".space/ is not in .gitignore",
				"Add a line with .space/ to .gitignore. Generated files must not be committed or watched.",
				".gitignore",
			);

const checkPlatform = (app: AppConfig, folder: string, units: readonly PlannedUnit[]) => {
	const first = units[0];
	return app.platform === "cloudflare" || first === undefined
		? Effect.void
		: fail(
				"PLATFORM_UNSUPPORTED",
				`${app.dir}/${folder}/ only runs on Cloudflare, but App ${app.name} runs on ${app.platform}`,
				`Remove ${app.dir}/${folder}/, or give App ${app.name} the Cloudflare Platform in infra/app.ts.`,
				first.file,
			);
};

/** A Lambda's response is buffered, so an AWS App can't hold a Channel's stream open. */
const checkChannels = (app: AppConfig, files: readonly string[]) => {
	const first = files[0];
	return app.platform !== "aws" || first === undefined
		? Effect.void
		: fail(
				"CHANNEL_UNSUPPORTED",
				`${first} declares a Channel, but App ${app.name} runs on AWS, which has no Channels`,
				`Remove the Channel, or give App ${app.name} the Cloudflare or Node Platform in infra/app.ts. A live Query works on AWS.`,
				first,
			);
};

/** Checks one App's scanned folder against the Stack and works out everything codegen emits. */
export const planApp = Effect.fnUntraced(function* (
	tree: AppTree,
	app: AppConfig,
	stack: StackConfig,
	mode: Mode,
): Effect.fn.Return<AppPlan, SpaceError> {
	const { dir } = app;
	yield* stackName(stack.name);
	yield* checkGitignore(tree);
	if (!tree.entry && !app.observe)
		return yield* fail(
			"ENTRY_MISSING",
			`${dir}/entry.ts is missing`,
			'Every App has one: export default app(manifest, { services: [platform(manifest), resources(manifest)] }), with manifest from "#space/manifest.ts" and platform from "spacefn/platform". See the docs on the entry.',
			`${dir}/entry.ts`,
		);
	const durableObjects = yield* planClasses(dir, "durable-objects", tree.durableObjects, "DO");
	const workflows = yield* planClasses(dir, "workflows", tree.workflows, "WF");
	yield* checkPlatform(app, "durable-objects", durableObjects);
	yield* checkPlatform(app, "workflows", workflows);
	yield* checkChannels(app, tree.channelFiles);
	yield* checkDbFolders(tree, stack.databases);

	const all = yield* planRoutes(tree, dir, mode);
	yield* checkPublic(tree, dir, all);
	const { server: routes, ui } = yield* planUi(tree, dir, all);
	const lang = yield* planLang(dir, tree.lang, app.lang?.default, app.lang?.from);
	for (const page of ui) {
		const known = lang?.messages[lang.default] ?? {};
		const missing = page.namespaces.find((ns) => !(ns in known));
		if (missing !== undefined)
			return yield* fail(
				"LANG_NAMESPACE",
				`${page.file} loads the Namespace ${missing}, which ${dir}/lang/${lang?.default ?? "en"}/ lacks`,
				`Add ${dir}/lang/${lang?.default ?? "en"}/${missing}.json, or fix the name in Translation.load(...).`,
				page.file,
			);
	}

	return {
		platform: app.platform,
		name: app.name,
		stack: stack.name,
		dir,
		out: app.out,
		entry: app.entry ?? `${dir}/entry.ts`,
		...(app.observe ? { observe: app.observe } : {}),
		mode,
		folders: stack.folders,
		resources: app.uses,
		queued: tree.queuedFiles.filter((file) => {
			const module = MODULE_FILE.exec(file)?.[1];
			return !app.modules || module === undefined || app.modules.includes(module);
		}),
		routes,
		ui,
		head: tree.head,
		api: yield* planApi(tree.codeFiles, app.modules),
		middleware: planMiddleware(dir, tree.routes),
		errorPages: planErrorPages(dir, tree.routes),
		durableObjects,
		workflows,
		assets: yield* planAssets(dir, tree.assets),
		db: yield* planDb(tree, app),
		...(lang ? { lang } : {}),
		events: tree.eventTags,
		modules: moduleNames(tree.codeFiles),
	};
});
