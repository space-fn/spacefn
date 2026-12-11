/**
 * The contract between generated code and the Platforms. `space gen` writes
 * `.space/manifest.ts` (`.space/<app>/manifest.ts` with several Apps) as a
 * value of this type; `spacefn/internal/cloudflare` and `spacefn/internal/bun`
 * turn it into a running App. Module types make a wrong export a type error
 * in the generated file, so the editor flags it.
 */
import type { Layer } from "effect";

import type { DatabaseClass, DbOpen } from "./db/database.ts";
import type { DbDriver } from "./db/resource.ts";
import type { DocsBundle } from "./docs.ts";
import type { ApiHandlers } from "./http/api.ts";
import type { Middleware } from "./http/middleware.ts";
import type { Endpoint } from "./http/route.ts";
import type { LangModule } from "./lang/lang.ts";
import type { LocaleSource } from "./lang/locale.ts";
import type { Resource } from "./resource.ts";

interface ManifestRouteBase {
	/** Path for Effect's `HttpRouter`, e.g. `/users/:id` or `/files/*`. */
	readonly path: `/${string}`;
	readonly params: readonly string[];
	/** Name of the catch-all parameter, which the router reports as `*`. */
	readonly catchAll?: string;
	/** Source file from the app root, for error messages. */
	readonly file: string;
}

/** A file in `app/routes/` that is not a Page: one Endpoint, or one per method. */
export interface ManifestRoute extends ManifestRouteBase {
	readonly module: { readonly default: Endpoint | readonly Endpoint[] };
}

/** An Effect UI page in `app/routes/`, served by rendering the generated app. */
export interface ManifestUiPage extends ManifestRouteBase {
	/** Its case in the generated `AppRoute` union. */
	readonly tag: string;
}

/** The generated Effect UI app (`.space/ui/server.ts`) and the paths of its pages. */
export interface ManifestUi {
	readonly pages: readonly ManifestUiPage[];
	readonly module: {
		readonly App: unknown;
		readonly AppRoute: unknown;
		/** The browser entry's `<script>` and `<link>` tags. */
		readonly tags: () => string;
		/** Each page by its tag, for the server to check `access` and bind `.params` before it renders. */
		readonly pages: Readonly<Record<string, unknown>>;
	};
}

/** A module's `api.ts` and the `api.server.ts` beside it, whose default export is `Api.handle(...)`. */
export interface ManifestApi {
	/** The server file, from the app root. */
	readonly file: string;
	readonly shared: Readonly<Record<string, unknown>>;
	readonly server: { readonly default: ApiHandlers };
}

export interface ManifestModule {
	readonly file: string;
	readonly module: unknown;
}

/**
 * A `_middleware.ts` in `app/routes/` or a folder below it: one `middleware()`
 * or an array of them, the first outermost. The root one wraps every request;
 * a deeper one wraps the routes and pages in its folder.
 */
export interface ManifestMiddleware {
	/** The folder it covers, from the app root, e.g. `app/routes/admin`. */
	readonly folder: string;
	/** Set on the one directly in the App's `routes/`, which wraps every request. */
	readonly root?: boolean;
	readonly file: string;
	readonly module: { readonly default: Middleware | readonly Middleware[] };
}

/** The statuses an App can give its own Error page for. */
export type ErrorPageStatus = 404 | 500 | 503;

/** An Error page: `app/routes/_404.ts`, `_500.ts` or `_503.ts`, whose default export is a GET Endpoint. */
export interface ManifestErrorPage {
	readonly status: ErrorPageStatus;
	readonly file: string;
	readonly module: { readonly default: Endpoint };
}

export interface ManifestDb {
	readonly name: string;
	readonly driver: DbDriver;
	readonly binding: string;
	/** `manual`: `App.entry` leaves it to the app to open. Default `startup`. */
	readonly open?: DbOpen;
	/** The generated `.space/db/<name>.ts` module; its default export is the database class. */
	readonly module: { readonly default: DatabaseClass };
}

/**
 * An entry whose module has not been checked yet. The runtime accepts these and
 * checks each export itself, since plain JS or a cast can get past the types.
 */
export type Unchecked<T extends { readonly module: unknown }> = T extends unknown
	? Omit<T, "module"> & { readonly module: unknown }
	: never;

export interface SpaceManifest {
	/** The App's name, from `App.make`. */
	readonly name: string;
	/** Its Platform's name, for telemetry. */
	readonly platform?: string;
	/**
	 * Its Platform's Capabilities: `platform` from `spacefn/platform`, which the
	 * spacefn Vite plugin points at the App's Platform. `App.entry` provides them.
	 */
	readonly capabilities?: (manifest: SpaceManifest) => Layer.Any;
	/** Whether `space gen` wrote it for `space dev`. */
	readonly dev?: boolean;
	readonly routes: readonly ManifestRoute[];
	/** Set when `app/routes/` has Effect UI pages. */
	readonly ui?: ManifestUi;
	/** The Queries and Commands, with their handlers. */
	readonly api?: readonly ManifestApi[];
	/** Outer folders first. */
	readonly middleware: readonly ManifestMiddleware[];
	/** `_404.ts`, `_500.ts` and `_503.ts` in `app/routes/`, shown for HTML requests that end in that status. */
	readonly errorPages?: readonly ManifestErrorPage[];
	/** The Resources the App lists in `uses`, imported from `infra/`. */
	readonly resources: readonly Resource[];
	/** The modules that declare a Mailable or a Notification naming a queue: imported, so their classes are known. */
	readonly queued?: readonly unknown[];
	/** The databases it lists, with their generated service classes. */
	readonly db: readonly ManifestDb[];
	/** Set when `app/lang/` has Lang files. */
	readonly lang?: ManifestLang;
	/** Each Docs site it lists, rendered by `space gen` into `.space/docs/<name>.ts`. */
	readonly docs?: readonly ManifestDocs[];
}

export interface ManifestDocs {
	readonly name: string;
	readonly module: { readonly default: DocsBundle };
}

/** The generated `.space/lang/index.ts` and where a request's Locale comes from. */
export interface ManifestLang {
	readonly from?: readonly LocaleSource[];
	readonly module: LangModule;
}
