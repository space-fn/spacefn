import { Effect, Schema } from "effect";

import { DbDriver, type AppConfig, type Target } from "../app-config.ts";
import { RESERVED_QUERY_NAMES, type DbOpen, type MigrateOn } from "../db/database.ts";
import { SpaceError } from "../errors.ts";
import { isValidSchedule } from "../jobs/cron.ts";
import type { AnalyzedQuery, Migration } from "../sql/index.ts";
import { bindingName, pascalName, unitName } from "./names.ts";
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

export interface PlannedCron {
	readonly name: string;
	readonly file: string;
	/** Read from the `cron("...")` literal, since the infra must know it without running the file. */
	readonly schedule: string;
}

export interface PlannedDb {
	readonly name: string;
	readonly driver: DbDriver;
	readonly migrateOn: MigrateOn;
	/** `startup`: `databases(manifest)` opens it. `manual`: the app opens it, with `<Name>Db.layer(...)`. */
	readonly open: DbOpen;
	readonly binding: string;
	readonly migrations: readonly Migration[];
	readonly queries: readonly AnalyzedQuery[];
}

/** Everything codegen needs, checked. Rendering it cannot fail. */
export interface AppPlan {
	readonly target: Target;
	readonly name: string;
	readonly mode: Mode;
	/** The app's own code folders beside `app/`, from `package.json` `imports`. */
	readonly folders: readonly string[];
	readonly env: boolean;
	/** Files in `app/routes/` served on the server (routes and Datastar pages), most specific first. */
	readonly routes: readonly PlannedRoute[];
	/** Effect UI pages in `app/routes/`, most specific first: one app, rendered on the server and hydrated. */
	readonly ui: readonly PlannedUiPage[];
	/** Whether `app/head.ts` gives the Effect UI pages a shared head. */
	readonly head: boolean;
	/** The `*.server.ts` files in the code folders, each with its shared file. */
	readonly api: readonly PlannedApi[];
	/** `_middleware.ts` files in `app/routes/`, outer folders first. */
	readonly middleware: readonly PlannedMiddleware[];
	readonly queues: readonly PlannedUnit[];
	readonly crons: readonly PlannedCron[];
	readonly durableObjects: readonly PlannedClass[];
	readonly workflows: readonly PlannedClass[];
	/** Entry files in `app/assets/` (scripts and stylesheets). */
	readonly assets: readonly string[];
	readonly db: readonly PlannedDb[];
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

const planRoutes = Effect.fnUntraced(function* (tree: AppTree, mode: Mode) {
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
						file: `app/routes/${file}`,
					}),
			),
		);
		if (!parsed || (parsed.mode && parsed.mode !== mode)) continue;
		const route: PlannedRoute = { ...parsed, file: `app/routes/${file}` };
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

/** A file that imports Effect UI is a page of the app's Effect UI app. */
const UI_IMPORT = /\bfrom\s*["']effect\/ui(?:\/[^"']*)?["']/;

const pascal = (text: string) =>
	text
		.split(/[^A-Za-z0-9]+/)
		.filter(Boolean)
		.map((part) => part.charAt(0).toUpperCase() + part.slice(1))
		.join("");

/** `users/[id].ts` gives `UsersId`, `index.ts` gives `Index`, `(shop)/cart/index.ts` gives `Cart`. */
export const uiTag = (file: string): string => {
	const segments = file
		.replace(/^app\/routes\//, "")
		.replace(CODE_FILE, "")
		.replace(/\.(dev|prod)$/, "")
		.split("/")
		.filter((segment) => !/^\(.+\)$/.test(segment));
	if (segments.at(-1) === "index") segments.pop();
	const tag = segments.map(pascal).join("");
	return tag === "" ? "Index" : /^[0-9]/.test(tag) ? `Page${tag}` : tag;
};

/** Splits the routes into server routes and Effect UI pages, by what each file imports. */
const planUi = Effect.fnUntraced(function* (tree: AppTree, routes: readonly PlannedRoute[]) {
	const server: PlannedRoute[] = [];
	const ui: PlannedUiPage[] = [];
	const byTag = new Map<string, PlannedUiPage>();
	for (const route of routes) {
		const source = tree.routeSources[route.file.slice("app/routes/".length)] ?? "";
		if (!UI_IMPORT.test(source)) {
			server.push(route);
			continue;
		}
		const page = { ...route, tag: uiTag(route.file) };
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

/** Pairs each `*.server.ts` file with the shared file beside it: `api.server.ts` with `api.ts`. */
const planApi = Effect.fnUntraced(function* (files: readonly string[]) {
	const present = new Set(files);
	const api: PlannedApi[] = [];
	for (const server of files) {
		const match = SERVER_FILE.exec(server);
		if (!match) continue;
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

/** Every `_middleware.ts` in `app/routes/`, skipping private folders, outer folders first. */
const planMiddleware = (files: readonly string[]): PlannedMiddleware[] =>
	files
		.map((file) => ({ file, segments: file.split("/") }))
		.filter(
			({ segments }) =>
				MIDDLEWARE_FILE.test(segments.at(-1)!) &&
				!segments.slice(0, -1).some((segment) => segment.startsWith("_")),
		)
		.sort((a, b) => a.segments.length - b.segments.length || a.file.localeCompare(b.file))
		.map(({ file, segments }) => ({
			folder: ["app/routes", ...segments.slice(0, -1)].join("/"),
			file: `app/routes/${file}`,
		}));

const planUnits = (folder: string, files: readonly string[], prefix: string) =>
	Effect.forEach(unitFiles(files), (file) =>
		Effect.map(unitName(folder, file), (name) => ({
			name,
			file: `app/${folder}/${file}`,
			binding: bindingName(prefix, name),
		})),
	);

const planClasses = (folder: string, files: readonly string[], prefix: string) =>
	Effect.map(planUnits(folder, files, prefix), (units) =>
		units.map((unit) => ({ ...unit, className: pascalName(unit.name) })),
	);

/** An entry's name for `assets(...)`: `app/assets/main.ts` → `main`. */
export const assetEntryName = (file: string): string =>
	file
		.split("/")
		.pop()!
		.replace(/\.[^.]+$/, "");

/**
 * The URLs a `public/` file answers: its path, and for HTML what Cloudflare's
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
	files: readonly string[],
	routes: readonly PlannedRoute[],
) {
	const fixed = new Map<string, PlannedRoute>(
		routes.filter((route) => route.params.length === 0).map((route) => [route.path, route]),
	);
	for (const file of files)
		for (const url of publicUrls(file)) {
			const route = fixed.get(url);
			if (route)
				return yield* fail(
					"PUBLIC_SHADOWS_ROUTE",
					`public/${file} is served at ${url}, before ${route.file} could answer`,
					"Rename or move one of them.",
					`public/${file}`,
				);
		}
});

const planAssets = Effect.fnUntraced(function* (files: readonly string[]) {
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
				`app/assets/${file}`,
			);
		seen.set(base, file);
	}
	return entries.map((file) => `app/assets/${file}`);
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
					`app/db/${db.name}/queries`,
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
					`app/db/${db.name}/queries`,
				)
			: Effect.void;
	});

const CLOUDFLARE_ONLY_DRIVERS: ReadonlySet<DbDriver> = new Set(["d1", "durable-object"]);

/** `app/db/<name>/config.json`. */
const DbConfig = Schema.Struct({
	$schema: Schema.optional(Schema.String),
	driver: DbDriver,
	migrateOn: Schema.Literals(["startup", "call"]),
	open: Schema.optional(Schema.Literals(["startup", "manual"])),
});

const dbConfigOf = Effect.fnUntraced(function* (db: AppTree["db"][number], target: Target) {
	const file = `app/db/${db.name}/config.json`;
	const example = `{ "driver": "${target === "cloudflare" ? "d1" : "libsql"}", "migrateOn": "startup" }`;
	if (db.config === undefined)
		return yield* fail(
			"DB_CONFIG_MISSING",
			`app/db/${db.name}/ has no config.json`,
			`Create it: ${example}`,
			file,
		);
	const json = yield* Effect.try({
		try: () => JSON.parse(db.config!) as unknown,
		catch: (cause) =>
			new SpaceError({ code: "DB_CONFIG_INVALID", message: `Not JSON: ${String(cause)}`, file }),
	});
	return yield* Schema.decodeUnknownEffect(DbConfig)(json, { onExcessProperty: "error" }).pipe(
		Effect.mapError(
			(error) =>
				new SpaceError({
					code: "DB_CONFIG_INVALID",
					message: error.message,
					hint: `driver is d1, durable-object or libsql; migrateOn is startup or call; open, if set, is startup or manual. E.g. ${example}`,
					file,
				}),
		),
	);
});

const planDb = Effect.fnUntraced(function* (tree: AppTree, target: Target) {
	return yield* Effect.forEach(tree.db, (db) =>
		Effect.gen(function* () {
			const name = yield* unitName("db", db.name);
			yield* checkParamTypes(db);
			yield* checkQueryNames(db);
			const { driver, migrateOn, open = "startup" } = yield* dbConfigOf(db, target);
			if (target !== "cloudflare" && CLOUDFLARE_ONLY_DRIVERS.has(driver))
				return yield* fail(
					"TARGET_UNSUPPORTED",
					`Database "${name}" uses the ${driver} driver, which only runs on Cloudflare`,
					`Use "libsql" for target "${target}".`,
					`app/db/${db.name}/config.json`,
				);
			return {
				name,
				driver,
				migrateOn,
				open,
				binding: bindingName("DB", name),
				migrations: db.migrations,
				queries: db.queries,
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

const checkTarget = (target: Target, folder: string, units: readonly PlannedUnit[]) => {
	const first = units[0];
	return target === "cloudflare" || first === undefined
		? Effect.void
		: fail(
				"TARGET_UNSUPPORTED",
				`app/${folder}/ only runs on Cloudflare, but the target is "${target}"`,
				`Remove app/${folder}/, or set space({ target: "cloudflare" }) in configs/vite.ts.`,
				first.file,
			);
};

const CRON_LITERAL = /\bcron\(\s*(["'`])([^"'`$]*)\1\s*,/;

/** Each cron with the schedule of its `cron("...", job)` call. */
const planCrons = Effect.fnUntraced(function* (tree: AppTree) {
	const crons: PlannedCron[] = [];
	for (const { name, file } of yield* planUnits("crons", tree.crons, "CRON")) {
		const source = tree.cronSources[file.slice("app/crons/".length)] ?? "";
		const literal = CRON_LITERAL.exec(source)?.[2];
		if (literal === undefined)
			return yield* fail(
				"CRON_SCHEDULE_LITERAL",
				"The schedule must be a string literal",
				'Write it in the file: export default cron("0 3 * * *", job). The infra reads it without running the file.',
				file,
			);
		const schedule = literal.trim().split(/\s+/).join(" ");
		if (!isValidSchedule(schedule))
			return yield* fail(
				"CRON_SCHEDULE",
				`"${schedule}" is not a five-field cron expression`,
				"Use minute hour day-of-month month day-of-week, e.g. 0 3 * * *",
				file,
			);
		crons.push({ name, file, schedule });
	}
	return crons;
});

/** Checks the scanned app against the config and works out everything codegen emits. */
export const planApp = Effect.fnUntraced(function* (
	tree: AppTree,
	config: AppConfig,
	mode: Mode,
): Effect.fn.Return<AppPlan, SpaceError> {
	yield* checkGitignore(tree);
	if (!tree.entry)
		return yield* fail(
			"ENTRY_MISSING",
			"app/entry.ts is missing",
			'Every app has one: export default app(manifest, { services: [platform, ...] }), with manifest from "#space/manifest.ts" and platform from "spacefn/platform". See the docs on the entry.',
			"app/entry.ts",
		);
	const durableObjects = yield* planClasses("durable-objects", tree.durableObjects, "DO");
	const workflows = yield* planClasses("workflows", tree.workflows, "WF");
	yield* checkTarget(config.target, "durable-objects", durableObjects);
	yield* checkTarget(config.target, "workflows", workflows);

	const all = yield* planRoutes(tree, mode);
	yield* checkPublic(tree.public, all);
	const { server: routes, ui } = yield* planUi(tree, all);

	return {
		target: config.target,
		name: config.name,
		mode,
		folders: config.folders,
		env: tree.env,
		routes,
		ui,
		head: tree.head,
		api: yield* planApi(tree.codeFiles),
		middleware: planMiddleware(tree.routes),
		queues: yield* planUnits("queues", tree.queues, "QUEUE"),
		crons: yield* planCrons(tree),
		durableObjects,
		workflows,
		assets: yield* planAssets(tree.assets),
		db: yield* planDb(tree, config.target),
	};
});
