import { Context, Effect, Layer, Option, Predicate } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { Router } from "effect/ui";
import { HtmlServer } from "effect/ui/html";

import { NotFound, SpaceError } from "../errors.ts";
import { endRender, enterRender, leaveRender, makeLangHolder } from "../lang/active.ts";
import { CurrentLocalePath, Locale } from "../lang/lang.ts";
import { directionOf } from "../lang/locale.ts";
import type { ManifestUi, Unchecked } from "../manifest.ts";
import { pageInfo, type RawParams } from "../ui/page.ts";
import { runCheck, checkSignedIn, toLogin } from "./access.ts";
import { bindRoute } from "./bind.ts";
import { noMiddleware, type AroundRoute } from "./middleware.ts";
import { handleErrors, HtmlErrorPage } from "./respond.ts";
import { CurrentRoute } from "./route.ts";

/** How long a render waits for its queries: what misses it renders loading, and the browser fetches it. */
const BUDGET = "500 millis";

/** What Effect UI's renderer times a render's phases with: `now` is read before each view, `view` called after it. */
interface Phases {
	readonly now: () => bigint;
	readonly view?: ((from: bigint, inst: never) => void) | undefined;
	readonly update?: unknown;
	readonly flush?: unknown;
}

/**
 * The renderer's phase timing (`Renderer.slowPhases`), by its key. It is the
 * one thing a render calls around each of its views, and Effect UI has no
 * public hook for that; test/lang/concurrent.test.ts fails if it moves.
 */
const RenderPhases = Context.Reference<((context: Context.Context<never>) => Phases) | undefined>(
	"effect/ui/Renderer/SlowPhases",
	{ defaultValue: () => undefined },
);

/**
 * `render` with Translations of its own. Views are plain functions that draw
 * whenever their Queries answer, between other requests' views, so the render
 * enters its holder before each of its views and leaves it after. Kit drawn
 * outside a Page (a Datastar page) then never sees a Page's Locale either.
 * With a Locale prefix, `routes` print under it while its views draw, as the
 * browser's do once it hydrates.
 */
const ownTranslations = <A, E, R>(
	render: Effect.Effect<A, E, R>,
	routes: Routes,
	prefix = "",
): Effect.Effect<A, E, R> =>
	Effect.contextWith((context: Context.Context<never>) => {
		const holder = makeLangHolder();
		const timing = Context.get(context, RenderPhases);
		let drawing = 0;
		const enter = () => {
			enterRender(holder);
			if (prefix && drawing++ === 0) routes.setBase(prefix);
		};
		const leave = () => {
			leaveRender();
			if (prefix && --drawing === 0) routes.setBase("");
		};
		return render.pipe(
			Effect.provideService(RenderPhases, (context) => {
				// An App's own phase timing keeps working.
				const inner = timing?.(context);
				return {
					...inner,
					now: () => {
						enter();
						return inner?.now() ?? 0n;
					},
					view: (from, inst) => {
						leave();
						inner?.view?.(from, inst);
					},
				};
			}),
			// A view that threw never left.
			Effect.ensuring(
				Effect.sync(() => {
					endRender();
					if (prefix && drawing > 0) routes.setBase("");
					drawing = 0;
				}),
			),
		);
	});

const attributes = (text: string) => (text.trim() === "" ? "" : ` ${text.trim()}`);

const LANG_DIR = /(^|\s)(lang|dir)=("[^"]*"|'[^']*'|\S+)/g;

/**
 * `<html>`'s `lang` and `dir`. With Lang files, the request's Locale's, over any the
 * head sets, as the browser hydrates in the document's language. Without, the head's,
 * else `en`.
 */
export const localeAttributes = (htmlAttributes: string, locale: string | undefined) => {
	if (locale === undefined && /(^|\s)lang=/.test(htmlAttributes)) return htmlAttributes;
	const lang = locale ?? "en";
	const rest = locale === undefined ? htmlAttributes : htmlAttributes.replace(LANG_DIR, "");
	return `lang="${lang}" dir="${directionOf(lang)}" ${rest.trim()}`.trim();
};

const escapeAttribute = (text: string) =>
	text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/**
 * With `Locale.path()`: a `<link rel="alternate" hreflang>` per Locale for the
 * page at `url`, its bare URL in the default Locale, and `x-default` for it.
 */
export const hreflangTags = (
	url: URL,
	paths: { readonly locales: readonly string[]; readonly defaultLocale: string },
): string => {
	const route = `${url.pathname}${url.search}`;
	const link = (hreflang: string, locale: string) => {
		const path = locale === paths.defaultLocale ? route : `/${locale}${route === "/" ? "" : route}`;
		return `<link rel="alternate" hreflang="${escapeAttribute(hreflang)}" href="${escapeAttribute(new URL(path, url.origin).href)}">`;
	};
	return [
		...paths.locales.map((locale) => link(locale, locale)),
		link("x-default", paths.defaultLocale),
	].join("\n");
};

/** The page around the rendered app: its head, the state the browser adopts and the browser entry. */
export const uiDocument = (
	rendered: HtmlServer.Rendered<unknown>,
	tags: string,
	/** The request's Locale, when the App has Lang files: `<html lang>`, which the browser reads. */
	locale?: string,
): string =>
	`<!doctype html>
<html${attributes(localeAttributes(rendered.htmlAttributes, locale))}>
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
		hint: "Run space gen: .space/ui/server.ts exports App, AppRoute, tags and pages.",
		file: ".space/ui/server.ts",
	});

/**
 * Checks a page's sign-in, binds its `.params`, then runs its Check with
 * them: a visitor who must sign in goes to `/login?to=` the page, a param that
 * names nothing gets a 404, a refused one a 403. Only then does the page render.
 */
const admit = (page: unknown, raw: RawParams) =>
	Effect.gen(function* () {
		const info = pageInfo(page);
		if (!info) return undefined;
		const refused = yield* Effect.gen(function* () {
			const user = yield* checkSignedIn(info.access);
			const params = yield* bindRoute(info.bindings, raw);
			yield* runCheck(info.access, { user, payload: raw, params });
		}).pipe(
			Effect.as(undefined),
			Effect.catchTag("Unauthorized", () =>
				Effect.map(HttpServerRequest.HttpServerRequest, (request) => toLogin(request.url)),
			),
		);
		return refused;
	});

/**
 * Serves the Effect UI pages: each page's path renders the whole app on the
 * server, for the browser entry to hydrate, inside the folders' middleware.
 * A Page's `access` and `.params` are checked first. The browser then
 * navigates between pages itself; there the Queries' and Commands' own
 * `access` guards the data.
 */
export const uiLayer = (
	ui: Unchecked<ManifestUi> | undefined,
	around: AroundRoute = noMiddleware,
	/** More tags for every page's head: the browser-exception reporter, when the App uses Observe. */
	extraTags = "",
	/** Whether the App has Lang files: the app then takes the request's Locale as a prop. */
	lang = false,
): Layer.Layer<never, SpaceError, HttpRouter.HttpRouter> =>
	Layer.effectDiscard(
		Effect.gen(function* () {
			if (!ui || ui.pages.length === 0) return;
			const module = ui.module as Partial<ManifestUi["module"]>;
			const { App, AppRoute, tags, pages } = module;
			if (!App || !isRoutes(AppRoute) || typeof tags !== "function" || !Predicate.isObject(pages))
				return yield* uiError("The generated Effect UI app is incomplete");
			const router = yield* HttpRouter.HttpRouter;
			const props = lang
				? Effect.all([Router.props(AppRoute), Locale.current]).pipe(
						Effect.map(([props, locale]) => ({ ...props, locale })),
					)
				: Router.props(AppRoute);
			const render = HtmlServer.renderToHtml(App as never, props, {
				budget: BUDGET,
			}) as Effect.Effect<HtmlServer.Rendered<unknown>>; // the app's requirements are the services provided around the router
			const respond = Effect.gen(function* () {
				const request = yield* HttpServerRequest.HttpServerRequest;
				const resolved = AppRoute.resolve(request.url);
				// The App's `_404`, else the Kit's.
				if (Option.isNone(resolved)) return yield* new NotFound({});
				const { invalid, notFound, redirected, route } = resolved.value;
				if (notFound && (yield* HtmlErrorPage).has(404)) return yield* new NotFound({});
				if (redirected || invalid.length > 0)
					return HttpServerResponse.redirect(AppRoute.print(route), {
						status: invalid.length > 0 ? 302 : 301,
					});
				const { _tag, params } = route as { readonly _tag: string; readonly params?: RawParams };
				const refused = yield* admit(pages[_tag], params ?? {});
				if (refused) return refused;
				const paths = yield* CurrentLocalePath;
				const rendered = yield* ownTranslations(render, AppRoute, paths?.prefix).pipe(
					Effect.provide(Router.static({ routes: AppRoute, url: request.url })),
				);
				const locale = lang ? ((yield* Locale.current) as string) : undefined;
				const url = HttpServerRequest.toURL(request);
				const alternates = paths && Option.isSome(url) ? hreflangTags(url.value, paths) : undefined;
				const pageTags = [extraTags, alternates, tags()].filter(Boolean).join("\n");
				return HttpServerResponse.text(uiDocument(rendered, pageTags, locale), {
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
