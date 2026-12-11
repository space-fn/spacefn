import type { LocaleDefinition, PlatformName } from "./apps.ts";
import type { DatabaseInfo } from "./db/resource.ts";
import type { ResourceInfo } from "./resource.ts";

/** A Resource an App lists, and where `infra/` exports it, so generated code can import it. */
export interface UsedResource {
	readonly info: ResourceInfo & Readonly<Record<string, unknown>>;
	/** From the app root, e.g. `infra/env.ts`. */
	readonly file: string;
	readonly exportName: string;
}

/** One App of the Stack, as codegen needs it: plain data read from `infra/app.ts`. */
export interface AppConfig {
	readonly name: string;
	readonly platform: PlatformName;
	/** Its folder: `app` for a Stack of one App, else `app/<name>` (or `App.make`'s `routes`). */
	readonly dir: string;
	/** Its folder inside `.space/`: `""` for a Stack of one App, else its name. */
	readonly out: string;
	/** Its `uses`. */
	readonly uses: readonly UsedResource[];
	/** The entry module, from the app root. Default `<dir>/entry.ts`. */
	readonly entry?: string;
	/** Set on the Observe App: what codegen writes for it. */
	readonly observe?: ObserveConfig;
	/** From `App.make`'s `locale`. */
	readonly lang?: LocaleDefinition;
	/** From `App.make`'s `modules`: the modules whose `*.server.ts` files it serves. Default all. */
	readonly modules?: readonly string[];
}

/** The Observe App's generated parts: its entry, unless the app writes one, and its Database. */
export interface ObserveConfig {
	/** Where `infra/` exports the Observe Resource, for the generated entry. */
	readonly file: string;
	readonly exportName: string;
	/** Whether codegen writes the entry, `.space/observe/observe.ts`; else it is `app/observe/entry.ts`. */
	readonly generated: boolean;
	/** The driver of Observe's own Database, `DB_OBSERVE`. */
	readonly driver: "d1" | "postgres";
}

/** What codegen knows about the app besides `app/`: the Stack in `infra/app.ts` and `package.json`. */
export interface StackConfig {
	readonly name: string;
	readonly apps: readonly AppConfig[];
	/** Every database `infra/` declares, used or not, to tell an undeclared `database/<name>/`. */
	readonly databases: readonly DatabaseInfo[];
	/**
	 * Folders `package.json` `imports` maps, e.g. `lib` for `"#lib/*": "./lib/*"`
	 * (`.space` aside). Read with `app/` where all the app's code is wanted.
	 */
	readonly folders: readonly string[];
}
