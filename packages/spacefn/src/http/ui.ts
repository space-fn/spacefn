import { Context, Effect, Layer, Option, Predicate } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { RpcSerialization, RpcServer } from "effect/rpc";
import { Router } from "effect/ui";
import { HtmlServer } from "effect/ui/html";

import { SpaceError } from "../errors.ts";
import type { ManifestUi, Unchecked } from "../manifest.ts";
import { apiGroup, apiHandlers, apiServices, RPC_PATH, unimplemented } from "../ui/api.ts";
import { noMiddleware, type AroundRoute } from "./middleware.ts";
import { handleErrors } from "./respond.ts";
import { CurrentRoute } from "./route.ts";

/** How long a render waits for its queries: what misses it renders loading, and the browser fetches it. */
const BUDGET = "500 millis";

const attributes = (text: string) => (text.trim() === "" ? "" : ` ${text.trim()}`);

/** The page around the rendered app: its head, the state the browser adopts and the browser entry. */
export const uiDocument = (rendered: HtmlServer.Rendered<unknown>, tags: string): string =>
	`<!doctype html>
<html${attributes(rendered.htmlAttributes)}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${rendered.head}
${tags}
</head>
<body${attributes(rendered.bodyAttributes)}>
<div id="app">${rendered.html}</div>
<script type="application/json" id="space-state">${HtmlServer.serializeState(rendered.state)}</script>
</body>
</html>
`;

type Routes = Router.Routes;

const isRoutes = (value: unknown): value is Routes =>
	Predicate.hasProperty(value, "resolve") && Predicate.hasProperty(value, "print");

const uiError = (message: string) =>
	new SpaceError({
		code: "UI_EXPORT",
		message,
		hint: "Run space gen: .space/ui/server.ts exports App, AppRoute, tags, api and apiLayer.",
		file: ".space/ui/server.ts",
	});

const isLayer = (value: unknown): value is Layer.Layer<never, unknown> => Layer.isLayer(value);

/**
 * The server's queries and commands: their implementations, built once with the
 * app's services, and the RPC route the browser calls them through.
 */
const serveApi = (
	module: Pick<ManifestUi["module"], "api" | "apiLayer">,
	services: Context.Context<never>,
) =>
	Effect.gen(function* () {
		const declared = apiServices(module.api);
		if (!isLayer(module.apiLayer)) return yield* uiError("The generated apiLayer is not a Layer");
		const implemented = yield* Layer.build(module.apiLayer).pipe(
			Effect.provideContext(services),
			Effect.mapError(
				(cause) =>
					new SpaceError({
						code: "UI_API",
						message: `Could not build the *.server.ts implementations: ${String(cause)}`,
					}),
			),
		) as Effect.Effect<Context.Context<never>, SpaceError, import("effect").Scope.Scope>;
		const missing = unimplemented(declared, implemented);
		if (missing.length > 0)
			return yield* new SpaceError({
				code: "UI_API",
				message: `No *.server.ts implements ${missing.map((service) => service.key).join(", ")}`,
				hint: "Each Query and Command service a shared file exports needs its implementation in the *.server.ts file beside it, in the Layer it exports by default.",
			});
		if (declared.length > 0) {
			const group = apiGroup(declared);
			const handlers = yield* Layer.build(
				group.toLayer(apiHandlers(declared, implemented) as never),
			);
			const http = yield* RpcServer.toHttpEffect(group).pipe(
				Effect.provideContext(
					Context.merge(
						handlers,
						Context.make(RpcSerialization.RpcSerialization, RpcSerialization.ndjson),
					),
				),
			);
			const router = yield* HttpRouter.HttpRouter;
			yield* router.add(
				"POST",
				RPC_PATH,
				handleErrors(
					http as Effect.Effect<
						HttpServerResponse.HttpServerResponse,
						never,
						HttpServerRequest.HttpServerRequest
					>,
				),
			);
		}
		return implemented;
	});

/**
 * Serves the Effect UI pages: each page's path renders the whole app on the
 * server, for the browser entry to hydrate, inside the folders' middleware.
 * The browser then navigates between pages itself.
 */
export const uiLayer = (
	ui: Unchecked<ManifestUi> | undefined,
	around: AroundRoute = noMiddleware,
	services: Context.Context<never> = Context.empty(),
): Layer.Layer<never, SpaceError, HttpRouter.HttpRouter> =>
	Layer.effectDiscard(
		Effect.gen(function* () {
			if (!ui || ui.pages.length === 0) return;
			const module = ui.module as Partial<ManifestUi["module"]>;
			const { App, AppRoute, tags, api, apiLayer } = module;
			if (!App || !isRoutes(AppRoute) || typeof tags !== "function" || !Array.isArray(api))
				return yield* uiError("The generated Effect UI app is incomplete");
			const implemented = yield* serveApi({ api, apiLayer }, services);
			const router = yield* HttpRouter.HttpRouter;
			const render = HtmlServer.renderToHtml(App as never, Router.props(AppRoute), {
				budget: BUDGET,
			}) as Effect.Effect<HtmlServer.Rendered<unknown>>; // the app's requirements are the services provided around the router
			const respond = Effect.gen(function* () {
				const request = yield* HttpServerRequest.HttpServerRequest;
				const resolved = AppRoute.resolve(request.url);
				if (Option.isNone(resolved)) return HttpServerResponse.text("Not found", { status: 404 });
				const { invalid, notFound, redirected, route } = resolved.value;
				if (redirected || invalid.length > 0)
					return HttpServerResponse.redirect(AppRoute.print(route), {
						status: invalid.length > 0 ? 302 : 301,
					});
				const rendered = yield* render.pipe(
					Effect.provide(Router.static({ routes: AppRoute, url: request.url })),
					Effect.updateContext((context: Context.Context<never>) =>
						Context.merge(context, implemented),
					),
				);
				return HttpServerResponse.text(uiDocument(rendered, tags()), {
					contentType: "text/html; charset=utf-8",
					status: notFound ? 404 : 200,
				});
			});
			for (const page of ui.pages)
				yield* router.add(
					"GET",
					page.path,
					handleErrors(around(page.file, handleErrors(respond))).pipe(
						Effect.provideService(
							CurrentRoute,
							CurrentRoute.of({ file: page.file, catchAll: page.catchAll }),
						),
					) as Effect.Effect<HttpServerResponse.HttpServerResponse>,
				);
		}),
	);
