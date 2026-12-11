// Reads `infra/`: the Stack in `infra/app.ts` and where each Resource is exported, as plain data for codegen.
// A Bun project without `infra/app.ts` declares its Resources in `config/` instead: one implicit App.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";

import { Console, Effect, Option, Predicate } from "effect";
import {
	loadFolders,
	type AppConfig,
	type StackConfig,
	type UsedResource,
} from "spacefn/internal/codegen";
import { SpaceError } from "spacefn/internal/runtime";
import {
	APP,
	envExample,
	INFRA,
	isObserve,
	isResource,
	OBSERVE,
	STACK,
	type AnyEnvVar,
	type App,
	type DatabaseInfo,
	type Observe,
	type StackInfo,
} from "spacefn/internal/runtime";

import { spacefnDir } from "./process.ts";

export const INFRA_FILE = "infra/app.ts";

/** Where a Bun project declares its Resources (ADR 0006). */
export const CONFIG_DIR = "config";

/** The Observe App's own entry, when it needs the app's `Auth` for `access`. */
export const OBSERVE_ENTRY = "app/observe/entry.ts";

/** Observe's folder in spacefn, from the app root: codegen reads it as the Observe App's folder. */
const observeDir = (root: string) =>
	relative(root, join(spacefnDir(), OBSERVE)).split(sep).join("/");

const infraError = (code: string, message: string, hint: string, file = INFRA_FILE) =>
	new SpaceError({ code, message, hint, file });

/** `<dir>/*.ts`, `app.ts` last so a Resource is found where it is declared. */
const tsFiles = (root: string, dir: string) =>
	(existsSync(join(root, dir)) ? readdirSync(join(root, dir)) : [])
		.filter((file) => file.endsWith(".ts") && !file.endsWith(".d.ts") && !file.includes(".test."))
		.sort((a, b) => Number(a === "app.ts") - Number(b === "app.ts") || a.localeCompare(b, "en"))
		.map((file) => `${dir}/${file}`);

const importFile = (root: string, file: string) =>
	Effect.tryPromise({
		try: async () => {
			const { runnerImport } = await import("vite");
			const { module } = await runnerImport<Record<string, unknown>>(join(root, file), {
				root,
				configFile: false,
				logLevel: "silent",
			});
			return module;
		},
		catch: (cause) =>
			infraError(
				"INFRA_LOAD",
				`Could not load ${file}: ${cause instanceof Error ? cause.message : String(cause)}`,
				"Fix the error above; infra/ files are plain TypeScript run by Node.",
				file,
			),
	});

const stackOf = (value: unknown): StackInfo | undefined =>
	Predicate.hasProperty(value, STACK) ? (value[STACK] as StackInfo) : undefined;

/**
 * The Stack of the app at `root`: its Apps and the Resources each lists,
 * with the `infra/` file and export each Resource comes from.
 */
export const loadInfra = (root: string): Effect.Effect<StackConfig, SpaceError> =>
	Effect.gen(function* () {
		// A Bun app with no Resources has app/ and no config/.
		const bun = existsSync(join(root, CONFIG_DIR)) || existsSync(join(root, "app"));
		if (!existsSync(join(root, INFRA_FILE)) && bun) return yield* loadConfig(root);
		if (!existsSync(join(root, INFRA_FILE)))
			return yield* infraError(
				"INFRA_MISSING",
				`No app/, ${CONFIG_DIR}/ or ${INFRA_FILE} found`,
				`On Bun, declare the app's Resources in ${CONFIG_DIR}/ (export const Greeting = Env.string("GREETING") in ${CONFIG_DIR}/env.ts). On Cloudflare, declare the Stack: export default Stack.make("my-app", { platform: Cloudflare, apps: [Web] })`,
			);
		const exported = new Map<string, Omit<UsedResource, "info">>();
		const databases = new Map<string, DatabaseInfo>();
		let stack: StackInfo | undefined;
		// A Stack's Resources may sit in config/, beside infra/app.ts, as on Bun.
		for (const file of [...tsFiles(root, "infra"), ...tsFiles(root, CONFIG_DIR)]) {
			const module = yield* importFile(root, file);
			for (const [exportName, value] of Object.entries(module)) {
				if (!isResource(value)) continue;
				const info = value[INFRA];
				if (!exported.has(info.key)) exported.set(info.key, { file, exportName });
				if (info.kind === "database") databases.set(info.name, info as DatabaseInfo);
			}
			if (file === INFRA_FILE) stack = stackOf(module.default);
		}
		if (!stack)
			return yield* infraError(
				"INFRA_STACK",
				`${INFRA_FILE}'s default export is not a Stack`,
				'export default Stack.make("my-app", { platform: Cloudflare, apps: [Web] }), with Stack from "spacefn/cloudflare"',
			);
		const { name, platform, apps } = stack;
		// Observe's App lives in .space/observe/, so a Stack of one App and Observe keeps app/ and .space/.
		const single = apps.filter((app) => !isObserve(app)).length === 1;
		const observe = apps.find(isObserve);
		const names = new Set<string>();
		const configs: AppConfig[] = [];
		for (const app of apps as readonly App[]) {
			const meta = app[APP];
			if (names.has(meta.name))
				return yield* infraError(
					"APP_DUPLICATE",
					`Two Apps are named ${meta.name}`,
					"Give each App its own name.",
				);
			names.add(meta.name);
			const uses: UsedResource[] = [];
			for (const resource of meta.uses) {
				const info = resource[INFRA];
				const at = exported.get(info.key);
				if (!at)
					return yield* infraError(
						"INFRA_UNEXPORTED",
						`App ${meta.name} uses ${info.key}, which no infra/ or config/ file exports`,
						"Export it from a file in config/, e.g. export const Emails = Queue.make(...) in config/queue.ts.",
					);
				// The App imports the file a Resource is in, and infra/app.ts holds the deploy's code.
				if (at.file === INFRA_FILE)
					return yield* infraError(
						"INFRA_RESOURCE_FILE",
						`App ${meta.name} uses ${info.key}, which is declared in ${INFRA_FILE}`,
						`Move ${at.exportName} to a file of its own in infra/ (infra/env.ts, say) and import it in ${INFRA_FILE}: the App's code imports that file, and must not import the Stack.`,
					);
				if (!uses.some((used) => used.info.key === info.key))
					uses.push({ info: info as UsedResource["info"], ...at });
				if (info.kind === OBSERVE && !observe)
					return yield* infraError(
						"OBSERVE_UNLISTED",
						`App ${meta.name} reports to Observe, which the Stack's apps don't list`,
						"Add it to the Stack: Stack.make(name, { platform, apps: [Web, Dashboard] }).",
					);
			}
			if (isObserve(app)) {
				const at = exported.get(app[INFRA].key);
				if (!at || at.file === INFRA_FILE)
					return yield* infraError(
						"OBSERVE_FILE",
						"Observe is not exported from a file of its own in infra/",
						"Declare it in infra/observe.ts (export const Dashboard = Observe.make(...)): its App imports that file, which must not import the Stack.",
					);
				configs.push(yield* observeApp(root, app, (meta.platform ?? platform).name, at, uses));
				continue;
			}
			configs.push({
				name: meta.name,
				platform: (meta.platform ?? platform).name,
				dir: meta.routes ?? (single ? "app" : `app/${meta.name}`),
				out: single ? "" : meta.name,
				uses,
				...(meta.lang ? { lang: meta.lang } : {}),
				...(meta.modules ? { modules: meta.modules } : {}),
			});
		}
		return {
			name,
			apps: configs,
			databases: [...databases.values()],
			folders: yield* Effect.promise(() => loadFolders(root)),
		};
	});

/** The project's name, from `package.json`, else its folder's. */
const projectName = (root: string): string => {
	try {
		const { name } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
			readonly name?: unknown;
		};
		if (typeof name === "string" && name !== "") return name.replace(/^@[^/]+\//, "");
	} catch {}
	return basename(root);
};

/** `.env.example` from the declared env variables, rewritten only when they change. */
const writeEnvExample = (root: string, vars: readonly AnyEnvVar[]) =>
	Effect.map(envExample(vars), (text) => {
		const file = join(root, ".env.example");
		if (vars.length > 0 && (!existsSync(file) || readFileSync(file, "utf8") !== text))
			writeFileSync(file, text);
	});

/**
 * The Observe App: its own entry with `access`, else the generated one, and
 * its Database on D1 on Cloudflare, Postgres (PGlite locally) on Bun.
 */
const observeApp = (
	root: string,
	app: App,
	platform: AppConfig["platform"],
	at: { readonly file: string; readonly exportName: string },
	uses: readonly UsedResource[],
): Effect.Effect<AppConfig, SpaceError> => {
	const own = (app as Observe)[INFRA].access;
	if (own && !existsSync(join(root, OBSERVE_ENTRY)))
		return Effect.fail(
			infraError(
				"OBSERVE_ENTRY",
				`Observe has access, so it needs ${OBSERVE_ENTRY}`,
				'Write it: export default observe(manifest, Dashboard, { services: [platform(manifest), resources(manifest), Auth.session({ user: User })] }), with observe from "spacefn/internal/observe" and manifest from "#space/observe/manifest.ts".',
				OBSERVE_ENTRY,
			),
		);
	return Effect.succeed({
		name: OBSERVE,
		platform,
		dir: observeDir(root),
		out: OBSERVE,
		uses,
		entry: own ? OBSERVE_ENTRY : `.space/${OBSERVE}/observe.ts`,
		observe: {
			...at,
			generated: !own,
			driver: platform === "cloudflare" ? "d1" : "postgres",
		},
	});
};

/**
 * A Bun project with no Stack: one implicit App on Bun, serving `app/`, that
 * uses every Resource `config/*.ts` exports (no `App.make`, no `uses`).
 * An `Observe.make` there adds the Observe App, which that App reports to.
 */
const loadConfig = (root: string): Effect.Effect<StackConfig, SpaceError> =>
	Effect.gen(function* () {
		const uses: UsedResource[] = [];
		const databases: DatabaseInfo[] = [];
		const envVars: AnyEnvVar[] = [];
		let observe:
			| { readonly app: App; readonly file: string; readonly exportName: string }
			| undefined;
		for (const file of tsFiles(root, CONFIG_DIR)) {
			const module = yield* importFile(root, file);
			for (const [exportName, value] of Object.entries(module)) {
				if (!isResource(value)) continue;
				const info = value[INFRA];
				if (uses.some((used) => used.info.key === info.key)) continue;
				if (isObserve(value)) observe = { app: value, file, exportName };
				uses.push({ info: info as UsedResource["info"], file, exportName });
				if (info.kind === "database") databases.push(info as DatabaseInfo);
				if (info.kind === "env") envVars.push(value as AnyEnvVar);
			}
		}
		yield* writeEnvExample(root, envVars);
		const name = projectName(root);
		const apps: AppConfig[] = [{ name, platform: "bun", dir: "app", out: "", uses }];
		if (observe) {
			// Observe's own code gets what its `uses` lists, as config/ exports it.
			const own = new Set(observe.app[APP].uses.map((resource) => resource[INFRA].key));
			const its = uses.filter((used) => own.has(used.info.key));
			apps.push(yield* observeApp(root, observe.app, "bun", observe, its));
		}
		return {
			name,
			apps,
			databases,
			folders: yield* Effect.promise(() => loadFolders(root)),
		};
	});

/** One App of the Stack: the one named, else the only one besides Observe. */
export const pickApp = (
	stack: StackConfig,
	name: string | undefined,
): Effect.Effect<AppConfig, SpaceError> => {
	const own = stack.apps.filter((app) => !app.observe);
	const found = name
		? stack.apps.find((app) => app.name === name)
		: own.length === 1
			? own[0]
			: undefined;
	return found
		? Effect.succeed(found)
		: Effect.fail(
				infraError(
					"APP_PICK",
					name
						? `No App named ${name} in the Stack`
						: `The Stack has ${stack.apps.length} Apps: ${stack.apps.map((app) => app.name).join(", ")}`,
					"Pick one with --app <name> (SPACE_APP for Vite).",
				),
			);
};

/** Bun Apps run in Vite in dev; Cloudflare's in workerd through Alchemy. */
const onNode = (app: AppConfig) => app.platform !== "cloudflare";

/**
 * The App `space dev` serves on its own, with Vite: one on Bun, the
 * first of the Stack's without `--app`. Undefined when Alchemy runs the
 * Stack, as it does when every App is on Cloudflare.
 */
export const devApp = (
	stack: StackConfig,
	name: Option.Option<string>,
): Effect.Effect<AppConfig | undefined, SpaceError> => {
	if (Option.isSome(name))
		return Effect.map(pickApp(stack, name.value), (app) => (onNode(app) ? app : undefined));
	const own = stack.apps.filter((app) => !app.observe && onNode(app));
	const [first] = own;
	if (!first) return Effect.succeed(undefined);
	if (own.length === 1) return Effect.succeed(first);
	const others = own.slice(1).map((app) => app.name);
	return Effect.as(
		Console.log(
			`space dev: serving ${first.name}; pass --app ${others.join(" or --app ")} for another`,
		),
		first,
	);
};
