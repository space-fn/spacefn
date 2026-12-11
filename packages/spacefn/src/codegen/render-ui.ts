import type { AppPlan, PlannedApi, PlannedUiPage } from "./plan.ts";
import { GENERATED } from "./render-manifest.ts";

const str = JSON.stringify;

import { upFrom } from "./render-manifest.ts";

/** Import specifier from a file in the App's `.space/ui/` to a file given from the app root. */
const fromUi = (appFile: string, out: string): string => `../${upFrom(out)}${appFile}`;

/**
 * `Route.make(...)` for a page: its params are strings, and a catch-all is the `"*"` param. Each
 * search param its `Page.search` names is an optional string.
 */
const routeOf = (page: PlannedUiPage) => {
	const params = page.params.filter((param) => param !== page.catchAll);
	const fields = (names: readonly string[], schema: string) =>
		`{ ${names.map((name) => `${name}: ${schema}`).join(", ")} }`;
	const options = [
		...(params.length ? [`params: ${fields(params, "Schema.String")}`] : []),
		...(page.search.length
			? [`search: ${fields(page.search, "Schema.optional(Schema.String)")}`]
			: []),
	];
	return options.length === 0
		? `Route.make(${str(page.path)})`
		: `Route.make(${str(page.path)}, { ${options.join(", ")} })`;
};

const renderRoutes = (pages: readonly PlannedUiPage[]) =>
	[
		GENERATED,
		'import { Schema } from "effect";',
		'import { Route } from "effect/ui";',
		"",
		"/** The Effect UI pages of app/routes/, by name. Build links with AppRoute.<Name>.href(...). */",
		"export const AppRoute = Route.union({",
		...pages.map((page) => `\t${page.tag}: ${routeOf(page)},`),
		"});",
		"export type AppRoute = typeof AppRoute.Type;",
		"",
	].join("\n");

const renderUiApp = (
	pages: readonly PlannedUiPage[],
	head: string | undefined,
	out: string,
	lang: boolean,
) =>
	[
		GENERATED,
		'import { Schema } from "effect";',
		'import { Router, UiSchema } from "effect/ui";',
		'import { Html } from "effect/ui/html";',
		'import { pageView } from "spacefn/internal/ui";',
		"",
		...(head ? [`import head from ${str(fromUi(head, out))};`] : []),
		...pages.map((page, i) => `import Page${i} from ${str(fromUi(page.file, out))};`),
		'import { AppRoute } from "./routes.ts";',
		"",
		"const Message = UiSchema.TaggedEnum({ ChangedRoute: { route: AppRoute } });",
		"",
		"/** The root: it holds the route and shows its page. The server renders it and the browser hydrates it. */",
		"export const App = Html.component({",
		'\tname: "App",',
		lang
			? "\tprops: Schema.Struct({ route: AppRoute, locale: Schema.String }),"
			: "\tprops: Schema.Struct({ route: AppRoute }),",
		"\tmodel: Schema.Struct({ route: AppRoute }),",
		"\tmessage: Message,",
		"}).make({",
		"\tinit: ($) => ({ route: $.props.route }),",
		"\tupdate: (_, message) => ({ route: message.route }),",
		...(head
			? [
					"\t// app/head.ts: what every page's head starts from; a page's own `head` adds to it.",
					"\thead: () => head,",
				]
			: []),
		"\tsubscriptions: ({ model }) => [",
		"\t\tRouter.subscription(AppRoute, model.route, (route) => Message.ChangedRoute({ route })),",
		"\t],",
		"\tview: (h, { route }) =>",
		"\t\tAppRoute.match(route, {",
		...pages.map(
			(page, i) =>
				`\t\t\t${page.tag}: (route) => pageView(h, Page${i}, route, AppRoute.printPath(route)${
					lang
						? `, { locale: h.props.locale, namespaces: ${str(["common", "kit", ...page.namespaces.filter((ns) => ns !== "common" && ns !== "kit")])} }`
						: ""
				}),`,
		),
		"\t\t}),",
		"});",
		"",
	].join("\n");

const renderApi = (api: readonly PlannedApi[], out: string) =>
	[
		GENERATED,
		"// Every api.ts: the Queries and Commands the browser calls; their handlers stay on the server.",
		...api.map((entry, i) => `import * as Shared${i} from ${str(fromUi(entry.shared, out))};`),
		"",
		`export const api = [${api.map((_, i) => `Shared${i}`).join(", ")}];`,
		"",
	].join("\n");

const renderClient = (lang: boolean, pathPrefix: boolean) =>
	[
		GENERATED,
		"// The browser entry: hydrates the server-rendered app, then navigates in the browser.",
		'import { Effect, Layer } from "effect";',
		'import { Router } from "effect/ui";',
		'import { BrowserRouter, HtmlHydrate } from "effect/ui/html";',
		lang
			? 'import { apiClient, translationLayer } from "spacefn/internal/ui";'
			: 'import { apiClient } from "spacefn/internal/ui";',
		'import { defineGestures } from "spacefn/kit/client";',
		"",
		...(lang ? ['import * as lang from "../lang/index.ts";'] : []),
		'import { api } from "./api.ts";',
		'import { App } from "./app.ts";',
		'import { AppRoute } from "./routes.ts";',
		"",
		"defineGestures();",
		'const state = JSON.parse(document.getElementById("space-state")?.textContent ?? "{}");',
		"",
		"Layer.launch(",
		...(lang
			? [
					"\tHtmlHydrate.hydrate(",
					"\t\tApp,",
					"\t\t// The Locale the server chose, which it wrote on <html lang>.",
					"\t\tRouter.props(AppRoute).pipe(Effect.map((props) => ({ ...props, locale: document.documentElement.lang }))),",
					'\t\tdocument.getElementById("app")!,',
					"\t\tstate,",
					"\t).pipe(",
					pathPrefix
						? "\t\tLayer.provide([BrowserRouter.layer({ routes: AppRoute, base: (segment) => lang.locales.some((locale) => locale === segment) }), apiClient(api), translationLayer(lang)]),"
						: "\t\tLayer.provide([BrowserRouter.layer({ routes: AppRoute }), apiClient(api), translationLayer(lang)]),",
				]
			: [
					'\tHtmlHydrate.hydrate(App, Router.props(AppRoute), document.getElementById("app")!, state).pipe(',
					"\t\tLayer.provide([BrowserRouter.layer({ routes: AppRoute }), apiClient(api)]),",
				]),
		"\t\t// The server's queries and commands, called over RPC.",
		"\t),",
		").pipe(Effect.runFork);",
		"",
	].join("\n");

const renderUiServer = (pages: readonly PlannedUiPage[], out: string) =>
	[
		GENERATED,
		"// What the server renders with: the app, its routes, the browser entry's tags and each page by name.",
		'import { uiTags } from "spacefn/assets";',
		"",
		...pages.map((page, i) => `import Page${i} from ${str(fromUi(page.file, out))};`),
		"",
		'export { App } from "./app.ts";',
		'export { AppRoute } from "./routes.ts";',
		"export const tags = uiTags;",
		"/** Each page by its route's name, so the server checks its `access` and `.params` first. */",
		`export const pages = { ${pages.map((page, i) => `${page.tag}: Page${i}`).join(", ")} };`,
		"",
	].join("\n");

/** The browser entry of the Effect UI app, from the app root: a Vite input when the app has pages. */
export const uiClientEntry = (out: string): string =>
	out ? `.space/${out}/ui/client.ts` : ".space/ui/client.ts";

/** `.space/ui/`, when `app/routes/` has Effect UI pages. */
export const renderUi = (plan: AppPlan): Record<string, string> =>
	plan.ui.length === 0
		? {}
		: {
				"ui/routes.ts": renderRoutes(plan.ui),
				"ui/app.ts": renderUiApp(
					plan.ui,
					plan.head ? `${plan.dir}/head.ts` : undefined,
					plan.out,
					plan.lang !== undefined,
				),
				"ui/api.ts": renderApi(plan.api, plan.out),
				"ui/client.ts": renderClient(
					plan.lang !== undefined,
					plan.lang?.from?.some((source) => source.kind === "path") ?? false,
				),
				"ui/server.ts": renderUiServer(plan.ui, plan.out),
			};
