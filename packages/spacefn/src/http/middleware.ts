import { Context, Effect, Layer, Predicate } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { BadRequest, SpaceError } from "../errors.ts";
import type { ManifestMiddleware, Unchecked } from "../manifest.ts";
import { UP_PATH } from "./health.ts";
import { errorPageResponse, handleErrors, INTERNAL, wantsHtml } from "./respond.ts";

/** The rest of the request: later middleware, then the matched route. */
export type HttpApp = Effect.Effect<HttpServerResponse.HttpServerResponse, unknown, any>;

const MiddlewareTypeId = "~spacefn/Middleware";

/** Wraps the rest of a request; a page's or route's `handle` takes the same function. */
export interface Middleware {
	(next: HttpApp): HttpApp;
	readonly [MiddlewareTypeId]: typeof MiddlewareTypeId;
}

/**
 * Declares middleware for a `_middleware.ts` file. It wraps a request: run
 * code before `next`, change its response after, or answer without calling
 * it. `app/routes/_middleware.ts` wraps every request; one in a folder below
 * wraps that folder's routes and pages, inside the outer ones. Export one, or
 * an array that runs first to last, the first outermost. A middleware is the
 * function itself, so it is also a page's or route's `handle`.
 *
 * ```ts
 * // app/routes/admin/_middleware.ts
 * export default [
 *   authenticated,
 *   middleware((next) => Effect.map(next, HttpServerResponse.setHeader("x-frame-options", "DENY"))),
 * ];
 * ```
 */
export const middleware = (apply: (next: HttpApp) => HttpApp): Middleware =>
	Object.assign((next: HttpApp) => apply(next), { [MiddlewareTypeId]: MiddlewareTypeId } as const);

export const isMiddleware = (value: unknown): value is Middleware =>
	Predicate.hasProperty(value, MiddlewareTypeId);

/** Where `_middleware.ts` files live; the one directly in it wraps every request. */
export const ROUTES_FOLDER = "app/routes";

const loadMiddleware = (
	entry: Unchecked<ManifestMiddleware>,
): Effect.Effect<readonly Middleware[], SpaceError> => {
	const value = (entry.module as { default?: unknown }).default;
	const list: readonly unknown[] = Array.isArray(value) ? value : [value];
	return list.length > 0 && list.every(isMiddleware)
		? Effect.succeed(list)
		: Effect.fail(
				new SpaceError({
					code: "MIDDLEWARE_EXPORT",
					message: "The default export is not a middleware or an array of them",
					hint: "Export it with: export default middleware((next) => ...), or export default [a, b]",
					file: entry.file,
				}),
			);
};

/**
 * Headers every response gets unless it sets its own: no MIME sniffing, so a
 * stored file is never run as a script or page, no framing by other sites,
 * no path or query (a reset token, say) in the `Referer` other sites get, no
 * handle on the page for a window another site opened it from or in, and no
 * Flash or PDF cross-domain policy.
 * There is no default `Content-Security-Policy`: it depends on what the App
 * loads, so set one in `_middleware.ts`.
 */
export const SECURITY_HEADERS = {
	"x-content-type-options": "nosniff",
	"x-frame-options": "SAMEORIGIN",
	"referrer-policy": "strict-origin-when-cross-origin",
	"cross-origin-opener-policy": "same-origin",
	"x-permitted-cross-domain-policies": "none",
} as const;

/** Over https, also sent: browsers keep to https for this host and its subdomains for a year. */
export const HSTS = {
	"strict-transport-security": "max-age=31536000; includeSubDomains",
} as const;

/**
 * What every Platform answers when the app itself can't (it didn't start, or
 * its handler threw): a 500 that says nothing of why, with the same
 * {@link SECURITY_HEADERS} as any other response.
 */
export const internalError = (request: Request): Response =>
	Response.json(
		{ error: "InternalServerError" },
		{
			status: 500,
			headers:
				request.url.startsWith("https:") ||
				request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() === "https"
					? { ...SECURITY_HEADERS, ...HSTS }
					: SECURITY_HEADERS,
		},
	);

/**
 * Sent with every response that sets no `Cache-Control` of its own: a shared cache (a CDN,
 * a proxy) must not keep it, and the browser asks again before it reuses it. A Page or an
 * answer often holds what only its visitor may see. Set your own to let one be cached.
 */
export const CACHE_CONTROL = { "cache-control": "private, no-cache" } as const;

const isHttps = (request: HttpServerRequest.HttpServerRequest) =>
	request.originalUrl.startsWith("https:") ||
	request.headers["x-forwarded-proto"]?.split(",")[0]?.trim() === "https";

const withSecurityHeaders = (
	response: HttpServerResponse.HttpServerResponse,
	request: HttpServerRequest.HttpServerRequest,
) =>
	Object.entries({
		...SECURITY_HEADERS,
		...CACHE_CONTROL,
		...(isHttps(request) ? HSTS : {}),
	}).reduce(
		(out, [name, value]) =>
			out.headers[name] === undefined ? HttpServerResponse.setHeader(out, name, value) : out,
		response,
	);

const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
// A tab, visible ASCII and Latin-1: what every runtime's `Headers` takes.
const HEADER_VALUE = /^[\t\x20-\x7e\x80-\xff]*$/;

/**
 * The response, or a logged 500 in its place when a header of it can't be sent: a line
 * break in a value, or a character outside Latin-1 (a file's name in `content-disposition`,
 * say). The runtime refuses such a header where nothing catches it, which would leave the
 * request without an answer.
 */
const sendable = (
	response: HttpServerResponse.HttpServerResponse,
	request: HttpServerRequest.HttpServerRequest,
): Effect.Effect<HttpServerResponse.HttpServerResponse> => {
	const bad = Object.entries(response.headers).find(
		([name, value]) => !HEADER_NAME.test(name) || !HEADER_VALUE.test(value),
	);
	if (!bad) return Effect.succeed(response);
	return Effect.as(
		Effect.logError(
			`The response's "${bad[0]}" header can't be sent: its value has a line break or a character outside Latin-1. Answered 500 instead`,
		),
		wantsHtml(request) ? errorPageResponse(500, undefined) : INTERNAL,
	);
};

/**
 * The path without doubled or trailing slashes, when the request's has them: `//admin/`
 * is `/admin`. Undefined when it is already so. A backslash is left alone: browsers read
 * `/\host` as another site.
 */
export const canonicalUrl = (url: string): string | undefined => {
	const at = url.search(/[?#]/);
	const path = at < 0 ? url : url.slice(0, at);
	if (!path.startsWith("/") || path.includes("\\")) return undefined;
	const canonical = path.replace(/\/{2,}/g, "/").replace(/(?<=.)\/$/, "");
	return canonical === path ? undefined : canonical + (at < 0 ? "" : url.slice(at));
};

const chainOf =
	(chain: readonly Middleware[]) =>
	(app: HttpApp): HttpApp =>
		chain.reduceRight((next, middleware) => middleware(next), app);

/**
 * Applies `before` (the entry's), then `app/routes/_middleware.ts`, to every request, with
 * {@link SECURITY_HEADERS} and error handling outermost: a failure in middleware, a handler or the router itself (no
 * matching route) becomes a proper response. So does a response with a header that can't be sent. A path with doubled or trailing slashes is redirected (308) to the one without. `GET /up` skips the chain, so a
 * health check needs no session. `services` is provided to the
 * middleware (the routes get the same context from `httpLayer`).
 */
export const middlewareLayer = (
	entries: readonly Unchecked<ManifestMiddleware>[],
	services: Context.Context<any> = Context.empty() as Context.Context<any>,
	before: readonly Middleware[] = [],
): Layer.Layer<never, SpaceError, HttpRouter.HttpRouter> =>
	Layer.unwrap(
		Effect.gen(function* () {
			const apply = chainOf([
				...before,
				...(yield* Effect.forEach(entries, loadMiddleware)).flat(),
			]);
			return HttpRouter.middleware(
				(app) =>
					Effect.provideContext(
						Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) => {
							// One URL per route, so a path rule in front (a WAF, a cache) sees what the App serves.
							const canonical = canonicalUrl(request.url);
							return Effect.map(
								canonical !== undefined
									? Effect.succeed(HttpServerResponse.redirect(canonical, { status: 308 }))
									: Effect.flatMap(
											handleErrors(
												// No database takes a NUL byte in text; answered here, it is not a 500 there.
												request.url.includes("%00")
													? Effect.fail(new BadRequest({ message: "The URL has a NUL byte (%00)" }))
													: request.url.split("?")[0] === UP_PATH
														? app
														: apply(app),
											),
											(response) => sendable(response, request),
										),
								(response) => withSecurityHeaders(response, request),
							);
						}),
						services,
					) as never,
				{ global: true },
			) as Layer.Layer<never, never, HttpRouter.HttpRouter>;
		}),
	);

/** Wraps a route's or page's handler, given its file, in the middleware of the folders it is in. */
export type AroundRoute = (file: string, app: HttpApp) => HttpApp;

export const noMiddleware: AroundRoute = (_, app) => app;

/**
 * The `_middleware.ts` files below `app/routes/`, outer folders first, as an
 * {@link AroundRoute}. Loaded once, so a bad export fails at startup.
 */
export const scopedMiddleware = (
	entries: readonly Unchecked<ManifestMiddleware>[],
): Effect.Effect<AroundRoute, SpaceError> =>
	Effect.map(
		Effect.forEach(entries, (entry) =>
			Effect.map(loadMiddleware(entry), (chain) => ({ folder: entry.folder, chain })),
		),
		(loaded) => {
			const byDepth = [...loaded].sort((a, b) => a.folder.length - b.folder.length);
			return (file, app) =>
				chainOf(
					byDepth
						.filter(({ folder }) => file.startsWith(`${folder}/`))
						.flatMap(({ chain }) => chain),
				)(app);
		},
	);
