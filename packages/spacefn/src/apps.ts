import type { Effect, Layer } from "effect";

import type { SpaceApp } from "./app.ts";
import type { ApiHandlers } from "./http/api.ts";
import type { Endpoint } from "./http/route.ts";
import type { LocaleSource } from "./lang/locale.ts";
import { INFRA, type Resource, type ResourceId, type ResourceInfo } from "./resource.ts";

/** The Platforms spacefn ships. Each is a module: `spacefn/cloudflare`, `spacefn/node`, `spacefn/aws`. */
export type PlatformName = "cloudflare" | "node" | "aws";

/** What `App.make` and codegen need of a **Platform**: its name. `spacefn/<name>` has the rest. */
export interface PlatformRef {
	readonly name: PlatformName;
}

/**
 * What each App's code needs, by App name. `space gen` augments it in
 * `.space/apps.d.ts` from the App's routes, `*.server.ts` files and
 * `entry.ts`, so `App.make` can check them against `uses`.
 */
export interface AppRequirements {}

type IsAny<T> = 0 extends 1 & T ? true : false;

/** The Resource services in `R`, ignoring an `any` (an untyped loader, say). */
type ResourcesIn<R> = IsAny<R> extends true ? never : Extract<R, ResourceId<string>>;

/** The Resource services a module's default export needs. */
export type RequirementsOf<Module> = Module extends { readonly default: infer D }
	? IsAny<D> extends true
		? never
		: D extends Endpoint<infer R>
			? ResourcesIn<R>
			: D extends readonly Endpoint<infer R>[]
				? ResourcesIn<R>
				: D extends ApiHandlers<infer R>
					? ResourcesIn<R>
					: D extends SpaceApp<infer R>
						? ResourcesIn<R>
						: D extends Layer.Layer<any, any, infer R>
							? ResourcesIn<R>
							: D extends Effect.Effect<any, any, infer R>
								? ResourcesIn<R>
								: never
	: never;

type KeysOf<R> = R extends ResourceId<infer K> ? K : never;
type ListedKeys<U> = U extends readonly (infer X)[]
	? X extends Resource<infer I>
		? I["key"]
		: never
	: never;
/** The Resources an App's code needs but its `uses` doesn't list. */
export type MissingResources<Name extends string, U> = Name extends keyof AppRequirements
	? Exclude<KeysOf<AppRequirements[Name]>, ListedKeys<U>>
	: never;

/** The Resources that services `R` need but `uses` `U` doesn't list. */
export type UnlistedResources<R, U> = Exclude<KeysOf<ResourcesIn<R>>, ListedKeys<U>>;

/** A type error naming the missing Resources, when there are any. */
type Check<Missing> = [Missing] extends [never] ? unknown : { readonly "uses is missing": Missing };

export interface AppDefinition<U extends readonly Resource[] = readonly Resource[]> {
	/**
	 * The App's folder: `app/<name>` with its own `routes/` and `entry.ts`.
	 * Default `app` when the Stack has one App, else `app/<name>`.
	 */
	readonly routes?: string;
	/**
	 * Every Resource the App's code may use: env variables, databases, queues.
	 * A Job's queue is used by whoever dispatches it and by the App that runs it.
	 */
	readonly uses: U;
	/** Overrides the Stack's Platform. */
	readonly platform?: PlatformRef;
	/** Translations: `default` is the Locale whose Lang files give the keys and their types. Default `en`. */
	readonly lang?: LangDefinition;
}

/** An App's Translation settings, from `App.make`. */
export interface LangDefinition {
	/** The Locale whose Lang files give every key; `en` when not set. */
	readonly default?: string;
	/** Where a request's Locale comes from, first match wins: `[Locale.query(), Locale.cookie(), Locale.header()]`. The cookie, then `Accept-Language`, when not set. */
	readonly from?: readonly LocaleSource[];
}

export const APP = "~spacefn/app";

/** An **App**: one deployable unit and the Resources it may use. Plain data, read by the Stack and codegen. */
export interface App<
	Name extends string = string,
	U extends readonly Resource[] = readonly Resource[],
> {
	readonly [APP]: {
		readonly name: Name;
		readonly routes: string | undefined;
		readonly uses: U;
		readonly platform: PlatformRef | undefined;
		readonly lang?: LangDefinition;
	};
}

const NAME = /^[a-z][a-z0-9-]*$/;

export const App = {
	/**
	 * Declares an App, in `infra/app.ts`. It fails to type-check when the App's
	 * routes, `*.server.ts` files or entry (its Jobs, schedule and listeners
	 * included) need a Resource that `uses` doesn't list.
	 *
	 * ```ts
	 * export const Web = App.make("web", { uses: [Main, Greeting, Emails] });
	 * ```
	 */
	make: <const Name extends string, const U extends readonly Resource[]>(
		name: Name,
		definition: AppDefinition<U> & Check<MissingResources<Name, U>>,
	): App<Name, U> => {
		if (!NAME.test(name) || name === "db")
			throw new Error(
				`App "${name}" is not a valid name: use lowercase letters, digits and -, starting with a letter (and not "db").`,
			);
		return {
			[APP]: {
				name,
				routes: definition.routes,
				uses: definition.uses,
				platform: definition.platform,
				...(definition.lang ? { lang: definition.lang } : {}),
			},
		};
	},
} as const;

/** The resources an App lists, as plain info. */
export const appResources = (app: App): readonly ResourceInfo[] =>
	app[APP].uses.map((resource) => resource[INFRA]);

export const STACK = "~spacefn/stack";

/** What `Stack.make` (from `spacefn/infra`) attaches to the Alchemy stack, for codegen and the CLI. */
export interface StackInfo {
	readonly name: string;
	/** The default Platform of its Apps. */
	readonly platform: PlatformRef;
	readonly apps: readonly App[];
}
