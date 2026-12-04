// Reads `infra/`: the Stack in `infra/app.ts` and where each Resource is exported, as plain data for codegen.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { Effect, Predicate } from "effect";
import { SpaceError } from "spacefn";
import {
	loadFolders,
	type AppConfig,
	type StackConfig,
	type UsedResource,
} from "spacefn/internal/codegen";
import {
	APP,
	INFRA,
	isResource,
	STACK,
	type App,
	type DatabaseInfo,
	type StackInfo,
} from "spacefn/internal/runtime";

export const INFRA_FILE = "infra/app.ts";

const infraError = (code: string, message: string, hint: string, file = INFRA_FILE) =>
	new SpaceError({ code, message, hint, file });

/** `infra/*.ts`, `app.ts` last so a Resource is found where it is declared. */
const infraFiles = (root: string) =>
	readdirSync(join(root, "infra"))
		.filter((file) => file.endsWith(".ts") && !file.endsWith(".d.ts") && !file.includes(".test."))
		.sort((a, b) => Number(a === "app.ts") - Number(b === "app.ts") || a.localeCompare(b))
		.map((file) => `infra/${file}`);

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
		if (!existsSync(join(root, INFRA_FILE)))
			return yield* infraError(
				"INFRA_MISSING",
				`No ${INFRA_FILE} found`,
				'Declare the Stack: export default Stack.make("my-app", { platform: Cloudflare, apps: [Web] })',
			);
		const exported = new Map<string, Omit<UsedResource, "info">>();
		const databases = new Map<string, DatabaseInfo>();
		let stack: StackInfo | undefined;
		for (const file of infraFiles(root)) {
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
				'export default Stack.make("my-app", { platform: Cloudflare, apps: [Web] }), with Stack from "spacefn/infra"',
			);
		const { name, platform, apps } = stack;
		const single = apps.length === 1;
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
			for (const resource of [...meta.uses, ...meta.consumes]) {
				const info = resource[INFRA];
				const at = exported.get(info.key);
				if (!at)
					return yield* infraError(
						"INFRA_UNEXPORTED",
						`App ${meta.name} uses ${info.key}, which no infra/ file exports`,
						"Export it from a file in infra/, e.g. export const Emails = Queue.make(...) in infra/queue.ts.",
					);
				if (!uses.some((used) => used.info.key === info.key))
					uses.push({ info: info as UsedResource["info"], ...at });
			}
			configs.push({
				name: meta.name,
				platform: (meta.platform ?? platform).name,
				dir: meta.routes ?? (single ? "app" : `app/${meta.name}`),
				out: single ? "" : meta.name,
				uses,
				consumes: meta.consumes.map((queue) => queue[INFRA].name),
			});
		}
		return {
			name,
			apps: configs,
			databases: [...databases.values()],
			folders: yield* Effect.promise(() => loadFolders(root)),
		};
	});

/** One App of the Stack: the one named, else the only one. */
export const pickApp = (
	stack: StackConfig,
	name: string | undefined,
): Effect.Effect<AppConfig, SpaceError> => {
	const found = name
		? stack.apps.find((app) => app.name === name)
		: stack.apps.length === 1
			? stack.apps[0]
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
