import type { AppPlan, PlannedUiPage } from "./plan.ts";
import { GENERATED } from "./render-manifest.ts";

const str = JSON.stringify;

/** Import specifier from a file in `.space/ui/` to a file given from the app root. */
const fromUi = (appFile: string): string => `../../${appFile}`;

/** `Route.make(...)` for a page: its params are strings, and a catch-all is the `"*"` param. */
const routeOf = (page: PlannedUiPage) => {
	const params = page.params.filter((param) => param !== page.catchAll);
	return params.length === 0
		? `Route.make(${str(page.path)})`
		: `Route.make(${str(page.path)}, { params: { ${params.map((param) => `${param}: Schema.String`).join(", ")} } })`;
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

const renderUiApp = (pages: readonly PlannedUiPage[]) =>
	[
		GENERATED,
		'import { Schema } from "effect";',
		'import { Router, UiSchema } from "effect/ui";',
		'import { Html } from "effect/ui/html";',
		'import { pageView } from "spacefn/ui";',
		"",
		...pages.map((page, i) => `import Page${i} from ${str(fromUi(page.file))};`),
		'import { AppRoute } from "./routes.ts";',
		"",
		"const Message = UiSchema.TaggedEnum({ ChangedRoute: { route: AppRoute } });",
		"",
		"/** The root: it holds the route and shows its page. The server renders it and the browser hydrates it. */",
		"export const App = Html.component({",
		'\tname: "App",',
		"\tprops: Schema.Struct({ route: AppRoute }),",
		"\tmodel: Schema.Struct({ route: AppRoute }),",
		"\tmessage: Message,",
		"}).make({",
		"\tinit: ($) => ({ route: $.props.route }),",
		"\tupdate: (_, message) => ({ route: message.route }),",
		"\tsubscriptions: ({ model }) => [",
		"\t\tRouter.subscription(AppRoute, model.route, (route) => Message.ChangedRoute({ route })),",
		"\t],",
		"\tview: (h, { route }) =>",
		"\t\tAppRoute.match(route, {",
		...pages.map(
			(page, i) =>
				`\t\t\t${page.tag}: (route) => pageView(h, Page${i}, route, AppRoute.printPath(route)),`,
		),
		"\t\t}),",
		"});",
		"",
	].join("\n");

const renderClient = () =>
	[
		GENERATED,
		"// The browser entry: hydrates the server-rendered app, then navigates in the browser.",
		'import { Effect, Layer } from "effect";',
		'import { Router } from "effect/ui";',
		'import { BrowserRouter, HtmlHydrate } from "effect/ui/html";',
		"",
		'import { App } from "./app.ts";',
		'import { AppRoute } from "./routes.ts";',
		"",
		'const state = JSON.parse(document.getElementById("space-state")?.textContent ?? "{}");',
		"",
		"Layer.launch(",
		'\tHtmlHydrate.hydrate(App, Router.props(AppRoute), document.getElementById("app")!, state).pipe(',
		"\t\tLayer.provide(BrowserRouter.layer({ routes: AppRoute })),",
		"\t),",
		").pipe(Effect.runFork);",
		"",
	].join("\n");

const renderUiServer = () =>
	[
		GENERATED,
		"// What the server renders with: the app, its routes and the browser entry's tags.",
		'import { uiTags } from "spacefn/assets";',
		"",
		'export { App } from "./app.ts";',
		'export { AppRoute } from "./routes.ts";',
		"export const tags = uiTags;",
		"",
	].join("\n");

/** The browser entry of the Effect UI app, from the app root: a Vite input when the app has pages. */
export const UI_CLIENT_ENTRY = ".space/ui/client.ts";

/** `.space/ui/`, when `app/routes/` has Effect UI pages. */
export const renderUi = (plan: AppPlan): Record<string, string> =>
	plan.ui.length === 0
		? {}
		: {
				"ui/routes.ts": renderRoutes(plan.ui),
				"ui/app.ts": renderUiApp(plan.ui),
				"ui/client.ts": renderClient(),
				"ui/server.ts": renderUiServer(),
			};
