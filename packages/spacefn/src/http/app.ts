import { Context, Effect, Layer } from "effect";
import { HttpRouter } from "effect/http";

import type { SpaceError } from "../errors.ts";
import type {
	ManifestApi,
	ManifestDb,
	ManifestMiddleware,
	ManifestRoute,
	ManifestUi,
	Unchecked,
} from "../manifest.ts";
import type { Resource } from "../resource.ts";
import { buildApi, serveRpc } from "./api.ts";
import { healthRoute, pingsOf } from "./health.ts";
import { middlewareLayer, ROUTES_FOLDER, scopedMiddleware, type Middleware } from "./middleware.ts";
import { routesLayer } from "./route.ts";
import { uiLayer } from "./ui.ts";

/**
 * How the router matches paths. A segment may hold up to 1024 characters, not
 * find-my-way's 100, so a signed token fits in a path (`/reset-password/:token`).
 */
export const routerConfig = { maxParamLength: 1024 } as const;

const isRoot = (entry: Unchecked<ManifestMiddleware>) =>
	entry.root ?? entry.folder === ROUTES_FOLDER;

/**
 * Everything HTTP in the App, for a Platform to serve: the Pages and Endpoints
 * of its `routes/`, the Queries and Commands over RPC, and the middleware
 * chain, with every failure answered, and `services` (the App's Layers plus
 * the Platform's runtime Layers) provided to all of it, and `GET /up`. Fails when a
 * convention file exports the wrong thing.
 */
export const httpLayer = <E = never>(
	manifest: {
		readonly routes: readonly Unchecked<ManifestRoute>[];
		readonly ui?: Unchecked<ManifestUi> | undefined;
		readonly api?: readonly ManifestApi[] | undefined;
		readonly middleware: readonly Unchecked<ManifestMiddleware>[];
		readonly db?: readonly Unchecked<ManifestDb>[] | undefined;
		readonly resources?: readonly Resource[] | undefined;
	},
	services?: Layer.Layer<any, E>,
	extra: {
		/** Middleware outside the root `_middleware.ts`, around every request. */
		readonly before?: readonly Middleware[];
		/** Effect `HttpRouter` layers beside the file routes. */
		readonly routes?: readonly Layer.Any[];
	} = {},
): Layer.Layer<never, SpaceError | E, HttpRouter.HttpRouter> =>
	Layer.unwrap(
		Effect.gen(function* () {
			// Built once, so middleware and handlers share the same instances.
			const built = (
				services ? yield* Layer.build(services) : Context.empty()
			) as Context.Context<any>;
			const api = yield* buildApi(
				(manifest.api ?? []).map((entry) => ({
					shared: entry.shared as Readonly<Record<string, unknown>>,
					server: (entry.server as { readonly default?: unknown } | undefined)?.default,
					file: entry.file,
				})),
				built,
			);
			// The Queries' implementations beside the App's services: Pages and Endpoints bind params with them.
			const context = Context.merge(built, api.context) as Context.Context<any>;
			const provided = HttpRouter.provideRequest(Layer.succeedContext(context));
			const root = manifest.middleware.filter(isRoot);
			const around = yield* scopedMiddleware(manifest.middleware.filter((entry) => !isRoot(entry)));
			return Layer.mergeAll(
				routesLayer(manifest.routes, around).pipe(provided),
				uiLayer(manifest.ui, around).pipe(provided),
				Layer.effectDiscard(serveRpc(api)).pipe(provided),
				Layer.effectDiscard(healthRoute(pingsOf(manifest, built))),
				middlewareLayer(root, context, extra.before),
				...(extra.routes ?? []).map((routes) =>
					(routes as Layer.Layer<never, never, HttpRouter.HttpRouter>).pipe(provided),
				),
			) as Layer.Layer<never, SpaceError, HttpRouter.HttpRouter>;
		}),
	);
