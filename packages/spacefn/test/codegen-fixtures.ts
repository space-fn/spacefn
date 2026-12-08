// What codegen reads, as plain data: an App's scanned folder and the Stack from infra/app.ts.
import type { AppConfig, StackConfig, UsedResource } from "../src/app-config.ts";
import type { AppTree, DbFolder } from "../src/codegen/scan-app.ts";
import { Database, type DatabaseInfo, type DatabaseOptions } from "../src/db/resource.ts";
import { INFRA, type Resource } from "../src/resource.ts";

export const tree = (parts: Partial<AppTree> = {}): AppTree => ({
	entry: true,
	head: false,
	routes: [],
	routeSources: {},
	lang: {},
	codeFiles: [],
	channelFiles: [],
	queuedFiles: [],
	eventTags: [],
	durableObjects: [],
	workflows: [],
	assets: [],
	public: [],
	rootPublic: false,
	db: [],
	gitignore: "node_modules\n.space/\n",
	...parts,
});

export const dbFolder = (name: string, parts: Partial<DbFolder> = {}): DbFolder => ({
	name,
	migrations: [],
	snapshot: { dialect: "sqlite", tables: {} },
	queries: [],
	...parts,
});

/** A Resource as an App lists it, exported as `exportName` from `file`. */
export const used = (
	resource: Resource,
	exportName: string,
	file = "infra/app.ts",
): UsedResource => ({ info: resource[INFRA] as UsedResource["info"], file, exportName });

/** A database the App uses, declared in `infra/db.ts`. */
export const usedDb = (name: string, options: DatabaseOptions = {}): UsedResource =>
	used(Database.make(name, options), `${name[0]!.toUpperCase()}${name.slice(1)}`, "infra/db.ts");

export const appConfig = (parts: Partial<AppConfig> = {}): AppConfig => ({
	name: "todo",
	platform: "cloudflare",
	dir: "app",
	out: "",
	uses: [],
	...parts,
});

/** The Stack of `apps`, declaring the databases they use. */
export const stackConfig = (
	apps: readonly AppConfig[] = [appConfig()],
	parts: Partial<StackConfig> = {},
): StackConfig => ({
	name: "todo",
	apps,
	databases: apps.flatMap((app) =>
		app.uses
			.map((resource) => resource.info)
			.filter((info): info is DatabaseInfo & typeof info => info.kind === "database"),
	),
	folders: [],
	...parts,
});
