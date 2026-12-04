import type { PlatformName } from "./apps.ts";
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
	/** Its `uses`, then its `consumes`. */
	readonly uses: readonly UsedResource[];
	/** The queues it consumes, by name. */
	readonly consumes: readonly string[];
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
