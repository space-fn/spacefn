import { Context, Effect, Layer, Logger, type ManagedRuntime, Option, Tracer } from "effect";
import {
	HttpMiddleware,
	HttpRouter,
	HttpServer,
	HttpServerRequest,
	HttpServerResponse,
	UrlParams,
} from "effect/http";

import type { SpaceApp } from "../app.ts";
import { chainOverrides, CurrentLocale, CurrentLocalePath, LangModules } from "../lang/lang.ts";
import { DEFAULT_SOURCES, resolveLocale, setAppLocales, splitLocalePath } from "../lang/locale.ts";
import { OVERRIDES_PATH, overridesOf } from "../lang/overrides.ts";
import type {
	ManifestApi,
	ManifestDb,
	ManifestErrorPage,
	ManifestLang,
	ManifestMiddleware,
	ManifestRoute,
	ManifestUi,
	Unchecked,
} from "../manifest.ts";
import { CLIENT_ERRORS_PATH, clientErrors } from "../observe/client.ts";
import { CHANNELS_PATH } from "../realtime/channel.ts";
import { channelsRoute } from "../realtime/route.ts";
import type { Resource } from "../resource.ts";
import { BLOB_PATH } from "../services/blob-url.ts";
import { RPC_PATH } from "../ui/api.ts";
import { translationLayer } from "../ui/lang.ts";
import { buildApi, serveRpc } from "./api.ts";
import { blobRoute } from "./blob-route.ts";
import { csrf } from "./csrf.ts";
import { errorPagesOf, htmlErrorPages } from "./error-pages.ts";
import type { SpaceError } from "./errors.ts";
import { healthRoute, pingsOf } from "./health.ts";
import { inboxRoute } from "./inbox-route.ts";
import { maintenance } from "./maintenance.ts";
import {
	middleware,
	middlewareLayer,
	ROUTES_FOLDER,
	scopedMiddleware,
	type Middleware,
} from "./middleware.ts";
import { HtmlErrorPage } from "./respond.ts";
import { routesLayer } from "./route.ts";
import { uiLayer } from "./ui.ts";

/**
 * How the router matches paths. A segment may hold up to 1024 characters, not
 * find-my-way's 100, so a signed token fits in a path (`/reset-password/:token`).
 * Case counts, as in Rails and Laravel: `/Admin` is not `/admin`, so a path rule
 * in front of the App (a WAF, Cloudflare Access) and the App agree on what a path is.
 */
export const routerConfig = { maxParamLength: 1024, caseSensitive: true } as const;

/** A router path as a pattern: `:param` is one segment, a trailing `*` the rest. */
const patternOf = (path: string) =>
	new RegExp(
		`^${path
			.replace(/[.+?^${}()|[\]\\]/g, "\\$&")
			.replace(/:[^/]+/g, "[^/]+")
			.replace(/\/\*$/, "(?:/.*)?")}/?$`,
	);

/** Static paths before ones with params, as the router matches them. */
const byStatic = (a: { readonly path: string }, b: { readonly path: string }) =>
	(a.path.match(/[:*]/g)?.length ?? 0) - (b.path.match(/[:*]/g)?.length ?? 0);

/** The methods a span name can hold: a visitor chooses the method, and each name is a row in Observe. */
const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);

/**
 * Query parameters whose values a request span leaves out, beside Effect's
 * own (signed-URL signatures): what a sign-in, reset or OAuth link carries.
 */
export const REDACTED_PARAMS: readonly string[] = [
	"token",
	"code",
	"state",
	"signature",
	"sig",
	"password",
	"secret",
	"key",
	"api_key",
	"access_token",
	"refresh_token",
	"id_token",
	"client_secret",
];

/** The headers a caller can name a trace's parent with: W3C and B3. */
const TRACE_HEADERS = [
	"traceparent",
	"tracestate",
	"b3",
	"x-b3-traceid",
	"x-b3-spanid",
	"x-b3-sampled",
	"x-b3-flags",
	"x-b3-parentspanid",
];

/**
 * `request` without the headers that name a trace's parent. Anyone can send
 * them: with them a visitor could keep a request out of the traces, or put
 * it in a trace of their choosing.
 */
export const withoutTraceParent = (request: Request): Request => {
	if (!TRACE_HEADERS.some((name) => request.headers.has(name))) return request;
	const headers = new Headers(request.headers);
	for (const name of TRACE_HEADERS) headers.delete(name);
	return new Request(request, { headers });
};

/**
 * The request span's name, after what answers it: `Page /products/:id`,
 * `Endpoint POST /webhooks/stripe`, `RPC` for Queries and Commands (each has
 * its own span inside), else the method and `*`, so unmatched paths stay one name.
 */
export const requestSpanName = (manifest: {
	readonly routes: readonly { readonly path: string }[];
	readonly ui?: { readonly pages: readonly { readonly path: string }[] } | undefined;
}) => {
	const pages = [...(manifest.ui?.pages ?? [])].sort(byStatic).map((page) => ({
		pattern: patternOf(page.path),
		name: `Page ${page.path}`,
	}));
	const endpoints = [...manifest.routes].sort(byStatic).map((route) => ({
		pattern: patternOf(route.path),
		path: route.path,
	}));
	return (request: HttpServerRequest.HttpServerRequest) => {
		const path = new URL(request.url, "http://app").pathname;
		if (path === RPC_PATH) return "RPC";
		const method = METHODS.has(request.method) ? request.method : "OTHER";
		if (path === CLIENT_ERRORS_PATH) return `Endpoint ${method} ${CLIENT_ERRORS_PATH}`;
		if (path.startsWith(`${BLOB_PATH}/`)) return `Endpoint ${method} ${BLOB_PATH}/:bucket/*`;
		if (path.startsWith(`${CHANNELS_PATH}/`)) return `Endpoint ${method} ${CHANNELS_PATH}/*`;
		const page = request.method === "GET" ? pages.find((p) => p.pattern.test(path)) : undefined;
		if (page) return page.name;
		const endpoint = endpoints.find((e) => e.pattern.test(path));
		return endpoint ? `Endpoint ${method} ${endpoint.path}` : `${method} *`;
	};
};

/**
 * Chooses each request's Locale from the App's sources and provides it as
 * `CurrentLocale`. With `Locale.path()`, a URL's Locale prefix is taken off
 * before routing, `/fr/about` is served as `/about`, and the default Locale's
 * prefixed URL redirects to the bare one.
 */
export const localeMiddleware = (lang: ManifestLang): Middleware => {
	const sources = lang.from ?? DEFAULT_SOURCES;
	const { locales, defaultLocale } = lang.module;
	const pathPrefix = sources.some((source) => source.kind === "path");
	setAppLocales({ locales, defaultLocale, pathPrefix });
	return middleware((next) =>
		Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) => {
			const locale = resolveLocale(
				{ url: request.url, headers: request.headers, cookies: request.cookies },
				sources,
				locales,
				defaultLocale,
			);
			if (!pathPrefix) return Effect.provideService(next, CurrentLocale, locale);
			const split = splitLocalePath(request.url, locales);
			if (split?.locale === defaultLocale)
				return Effect.succeed(HttpServerResponse.redirect(split.rest, { status: 301 }));
			return next.pipe(
				Effect.provideService(CurrentLocale, locale),
				Effect.provideService(CurrentLocalePath, {
					prefix: split ? `/${split.locale}` : "",
					locales,
					defaultLocale,
				}),
				Effect.provideService(
					HttpServerRequest.HttpServerRequest,
					split ? request.modify({ url: split.rest }) : request,
				),
			);
		}),
	);
};

/** `GET /__space/lang/<locale>`: a Locale's Overrides, which the browser merges in when it loads a Page's Namespaces. */
const overridesRoute = (lang: ManifestLang) =>
	Effect.gen(function* () {
		const router = yield* HttpRouter.HttpRouter;
		yield* router.add(
			"GET",
			`${OVERRIDES_PATH}/:locale`,
			Effect.gen(function* () {
				const request = yield* HttpServerRequest.HttpServerRequest;
				const locale = decodeURIComponent(
					new URL(request.url, "http://localhost").pathname.slice(OVERRIDES_PATH.length + 1),
				);
				if (!lang.module.locales.includes(locale))
					return HttpServerResponse.jsonUnsafe({}, { status: 404 });
				return HttpServerResponse.jsonUnsafe(yield* overridesOf(locale), {
					headers: { "cache-control": "public, max-age=30" },
				});
			}),
		);
	});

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
		readonly errorPages?: readonly Unchecked<ManifestErrorPage>[] | undefined;
		readonly db?: readonly Unchecked<ManifestDb>[] | undefined;
		readonly name?: string;
		readonly resources?: readonly Resource[] | undefined;
		readonly lang?: ManifestLang | undefined;
		readonly dev?: boolean | undefined;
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
			const lang = manifest.lang;
			// The Pages' Translations load through a Query, as in the browser.
			const translations =
				lang && manifest.ui
					? yield* Layer.build(
							translationLayer(lang.module, (module, locale) =>
								Effect.provide(chainOverrides(module, locale), built),
							),
						)
					: (Context.empty() as Context.Context<any>);
			const pages = htmlErrorPages(yield* errorPagesOf(manifest.errorPages), manifest.dev === true);
			const context = Context.add(
				Context.mergeAll(
					lang ? Context.add(built, LangModules, lang.module) : built,
					api.context,
					translations,
				),
				HtmlErrorPage,
				pages,
			) as Context.Context<any>;
			const provided = HttpRouter.provideRequest(Layer.succeedContext(context));
			const root = manifest.middleware.filter(isRoot);
			const around = yield* scopedMiddleware(manifest.middleware.filter((entry) => !isRoot(entry)));
			const errors = clientErrors({ name: manifest.name ?? "", resources: manifest.resources });
			return Layer.mergeAll(
				routesLayer(manifest.routes, around).pipe(provided),
				uiLayer(manifest.ui, around, errors?.script, lang !== undefined).pipe(provided),
				...(errors ? [errors.routes.pipe(provided)] : []),
				Layer.effectDiscard(serveRpc(api)).pipe(provided),
				Layer.effectDiscard(channelsRoute(api.channels.map((channel) => channel.info))).pipe(
					provided,
				),
				Layer.effectDiscard(
					healthRoute(pingsOf(manifest, built), { names: manifest.dev === true }),
				),
				...(lang && manifest.ui ? [Layer.effectDiscard(overridesRoute(lang)).pipe(provided)] : []),
				Layer.effectDiscard(blobRoute(manifest.resources ?? [])).pipe(provided),
				middlewareLayer(root, context, [
					maintenance,
					...(lang ? [localeMiddleware(lang)] : []),
					...(extra.before ?? []),
				]),
				...(extra.routes ?? []).map((routes) =>
					(routes as Layer.Layer<never, never, HttpRouter.HttpRouter>).pipe(provided),
				),
				Layer.succeed(HttpMiddleware.SpanNameGenerator, requestSpanName(manifest)),
				// Effect's own names, spacefn's, and those the App's services add through the reference.
				Layer.succeed(UrlParams.CurrentRedactedNames, [
					...UrlParams.CurrentRedactedNames.defaultValue(),
					...REDACTED_PARAMS,
					...Context.get(built, UrlParams.CurrentRedactedNames),
				]),
				// The server's request span and log start outside `provided`: they need the
				// services' Tracer and loggers too.
				Layer.succeedContext(Context.pick(Tracer.Tracer, Logger.CurrentLoggers)(built)),
			) as Layer.Layer<never, SpaceError, HttpRouter.HttpRouter>;
		}),
	);

/**
 * The address the last `hops` trusted proxies vouch for: the entry `hops`
 * from the end of `X-Forwarded-For`, each proxy having appended the address
 * it saw. Undefined without trusted proxies, or when the header is shorter
 * than that: entries further left are the client's own claim.
 */
export const forwardedAddress = (header: string | null, hops: number): string | undefined => {
	if (!Number.isInteger(hops) || hops < 1 || !header) return undefined;
	const addresses = header
		.split(",")
		.map((address) => address.trim())
		.filter(Boolean);
	return addresses[addresses.length - hops];
};

/** The middleware around every request of an App: the cross-site check unless it is turned off, then the entry's `before`. */
export const outerMiddleware = (options: SpaceApp["options"]): readonly Middleware[] => [
	...(options.csrf === false ? [] : [csrf(options.csrf)]),
	...(options.before ?? []),
];

/** The client's address, when the server knows it, for `Input.clientAddress`. */
class ClientIp extends Context.Service<ClientIp, string | undefined>()("spacefn/ClientIp") {}

/**
 * The App's HTTP as a web handler on the services of `runtime`, for a
 * Platform. `handler` takes the client's address when the server knows it.
 */
export const webHandler = (
	space: SpaceApp,
	runtime: ManagedRuntime.ManagedRuntime<any, unknown>,
): {
	readonly handler: (request: Request, clientIp?: string) => Promise<Response>;
	readonly dispose: () => Promise<void>;
} => {
	const trustProxy = space.options.trustProxy ?? 0;
	const trustTraceParent = space.options.trustTraceParent ?? false;
	const http = HttpRouter.toWebHandler(
		httpLayer(space.manifest, Layer.effectContext(runtime.contextEffect), {
			before: outerMiddleware(space.options),
			routes: [
				...(space.options.routes ?? []),
				// Mail for the Inboxes: from Observe's test form in `space dev`, and
				// from a relay that signs it with INBOX_SECRET once deployed.
				...(space.options.inboxes?.length
					? [
							Layer.effectDiscard(
								inboxRoute(space.options.inboxes, { dev: space.manifest.dev === true }),
							),
						]
					: []),
			],
		}).pipe(Layer.provide(HttpServer.layerServices)),
		{
			memoMap: runtime.memoMap,
			routerConfig,
			disableLogger: space.options.requestLog === false,
			middleware: (handle) =>
				Effect.gen(function* () {
					const ip = yield* ClientIp;
					return yield* ip === undefined
						? handle
						: Effect.updateService(handle, HttpServerRequest.HttpServerRequest, (request) =>
								request.modify({ remoteAddress: Option.some(ip) }),
							);
				}),
		},
	);
	return {
		handler: (request, clientIp) =>
			http.handler(
				trustTraceParent ? request : withoutTraceParent(request),
				Context.make(
					ClientIp,
					forwardedAddress(request.headers.get("x-forwarded-for"), trustProxy) ?? clientIp,
				),
			),
		dispose: http.dispose,
	};
};
