---
icon: palette
---

# Frontend

An [Effect UI page](#effect-ui) is rendered on the server and then runs in the browser; a Datastar page is server-rendered `html` (see [Pages](3-pages.md)). What else runs in the browser is bundled by Vite from `app/assets/`, and each page loads only what it uses. Every section below has a tested app in `examples/`, which also ships in `node_modules/spacefn-docs/examples/`.

## Effect UI

The files in `app/routes/` that import `effect/ui` are one Effect UI app, which `space gen` writes to `.space/ui/`. A request for a page's URL renders the app on the server, in the folder's middleware, with the state the browser picks up: the browser hydrates it, and a link to another page changes the page in place. A link to a route or a Datastar page loads it as usual.

Each page has a name from its path, in `AppRoute` from `#space/ui/routes.ts`: `users/[id].ts` is `UsersId`, `index.ts` is `Index`. A page that declares a `route` prop gets its route, with the path's params as strings:

```ts [app/routes/users/[id].ts]
import { Schema } from "effect";
import { Html } from "effect/ui/html";

import { AppRoute } from "#space/ui/routes.ts";

export default Html.component({
	name: "UserPage",
	props: Schema.Struct({ route: AppRoute.cases.UsersId }),
	model: Schema.Struct({}),
	message: Schema.Never,
}).make({
	init: () => ({}),
	update: ($) => $.model,
	view: (h) =>
		h.main.children(
			h.h1.children(`User ${h.props.route.params.id}`),
			h.a.attr("href", AppRoute.Index.href()).children("Home"),
		),
});
```

Effect UI needs `"exactOptionalPropertyTypes": true` in `configs/tsconfig.json`. Every Effect UI page loads `app/assets/site.*`, when there is one, before the app's own bundle. A page can also import its CSS like any browser module, and it goes into the app's bundle.

### The head

`app/head.ts` is the head every page starts from: its title, `lang`, favicon and meta tags. A page adds its own with `head`, and its title goes through the `titleTemplate`. The browser keeps `<title>` and the tags current as it moves between pages:

```ts [app/head.ts]
import { Head } from "effect/ui";
import { HtmlHead } from "effect/ui/html";

export default [
	HtmlHead.lang("en"),
	Head.title("My app"),
	Head.titleTemplate((title) => (title === "My app" ? title : `${title} · My app`)),
	HtmlHead.link({ rel: "icon", href: "/favicon.svg", type: "image/svg+xml" }),
];
```

```ts [app/routes/counter.ts]
export default Html.component({ name: "CounterPage", model, message }).make({
	init,
	update,
	head: () => [Head.title("Counter")], // "Counter · My app"
	view,
});
```

`head` gets the page's model, props and queries, so a title can show what the page shows. Run `space gen` after adding or removing `app/head.ts`.

### Server queries and commands

A page reads data with a `Query.Service` and changes it with a `Command.Service`, from `effect/ui`. Declare them in a file the browser can import, which imports only `effect`, and implement them in the `*.server.ts` file beside it. `space gen` finds the `*.server.ts` files in the code folders (`modules/`, `lib/`):

```ts [modules/todos/api.ts]
import { Schema } from "effect";
import { Command, Query } from "effect/ui";

const Todos = Query.Tag("todos");

export class ListTodos extends Query.Service<ListTodos>()("todos/ListTodos", {
	success: Schema.Array(
		Schema.Struct({ id: Schema.Number, title: Schema.String, done: Schema.Boolean }),
	),
	staleTime: "1 minute",
	tags: [Todos],
}) {}

// Without `success`, a command sends nothing back; `invalidates` refetches the list.
export class AddTodo extends Command.Service<AddTodo>()("todos/AddTodo", {
	args: { title: Schema.NonEmptyString },
	invalidates: () => [Todos],
}) {}
```

The `*.server.ts` file's default export is a Layer of the implementations. The server builds it once with the app's services from `app/entry.ts`, so a body captures what it uses:

```ts [modules/todos/api.server.ts]
import { Effect, Layer } from "effect";

import { AddTodo, ListTodos } from "./api.ts";
import * as Todos from "./todos.ts";

const serve = <Args, A, E, R>(body: (args: Args) => Effect.Effect<A, E, R>) =>
	Effect.map(
		Effect.context<R>(),
		(services) => (args: Args) => body(args).pipe(Effect.orDie, Effect.provideContext(services)),
	);

export default Layer.mergeAll(
	ListTodos.toLayer(serve(() => Todos.list)),
	AddTodo.toLayer(serve(Todos.add)),
);
```

A page lists its queries, which run on the server for the first render, and runs commands from `update`: `$.run(AddTodo.make({ title }))`. In the browser each query and command is an `effect/rpc` call to `POST /__space/rpc`. The app doesn't start when a declared query or command has no implementation. A query or command declares its typed errors with `error`; anything else that fails in a body is a defect, which the browser sees as one. Request middleware doesn't run around these calls, so a body doesn't see services that middleware provides.

### Live queries

`invalidates` refetches in the tab that ran the command. To keep every open tab current, declare the query with `Query.StreamService` and back it with `Bus.watch` (see [Services](6-services.md#bus)): it sends the list, then sends it again whenever a change is published to the topic, from any tab, route, queue consumer or cron.

```ts [modules/todos/api.ts]
export class ListTodos extends Query.StreamService<ListTodos>()("todos/ListTodos", {
	success: Schema.Array(Todo),
}) {}
```

```ts [modules/todos/todos.ts]
export const list = MainDb.listTodos();
export const live = Bus.watch(["todos"], list);

export const add = ({ title }: { readonly title: string }) =>
	MainDb.addTodo({ title }).pipe(Effect.andThen(Bus.publish("todos", "changed")));
```

```ts [modules/todos/api.server.ts]
const serveStream = <Args, A, E, R>(body: (args: Args) => Stream.Stream<A, E, R>) =>
	Effect.map(
		Effect.context<R>(),
		(services) => (args: Args) => body(args).pipe(Stream.orDie, Stream.provideContext(services)),
	);

export default Layer.mergeAll(
	ListTodos.toLayer(serveStream(() => Todos.live)),
	AddTodo.toLayer(serve(Todos.add)),
);
```

The first render on the server uses the stream's first element; after hydration the browser opens it over the same RPC endpoint and keeps it open while the page shows the query. Its commands then need no `invalidates`. The starters do this.

## Where browser code goes

The same split as the rest of the app (see [Conventions](../2-conventions.md#where-code-goes)):

```txt
my-app/
├── app/
│   └── assets/
│       └── site.css         the entry on every page: @imports the stylesheets
├── modules/
│   └── <feature>/
│       ├── client/          its other browser code, such as web components
│       └── <feature>.css    its styles
├── lib/
│   └── ui/                  the UI kit: components, design tokens
└── public/                  files served as they are at /
```

An entry is each file directly in `app/assets/`, named after the file: `app/assets/site.css` is `site`. Every Effect UI page loads `site` (a `site.ts` too, if there is one). Keep entries to a few lines, so the code itself lives with its feature:

```css [app/assets/site.css]
@import "#lib/ui/base.css";
@import "#modules/todos/todos.css";
```

`#lib/...` and `#modules/...` imports work in CSS too.

## Loading entries

An Effect UI page needs nothing here: it gets `site`, and the browser code that hydrates it, which bundles what its components import. The rest of this section is for [Datastar](#datastar) pages.

`assets(...)` from `spacefn/assets` gives the `<script>` and `<link>` tags of the entries you name, in that order. The layout loads what every page needs; a page that needs more passes its own, so a heavy script is only downloaded where it's used:

```ts [lib/ui/layout.ts]
import { html, type HtmlValue } from "spacefn";
import { assets } from "spacefn/assets";

export const layout = (title: string, body: HtmlValue, head: HtmlValue = "") =>
	html`<!doctype html>
		<html lang="en">
			<head>
				<title>${title}</title>
				${assets("site")} ${head}
			</head>
			<body>
				${body}
			</body>
		</html>`;
```

```ts [app/routes/index.ts]
render: (ctx) => layout("Sales", salesPage(ctx.data), assets("charts")),
```

In dev the tags point at the sources, after Vite's client and what plugins add to a page's head (React's refresh preamble, for one). In a build they point at the hashed files, with their CSS and preloads. A tag two entries share comes once. The names are typed: `assets("mian")` is a type error, and so is loading an entry that was deleted.

## Public files

Files in `public/`, at the app root, are served as they are at `/`: `public/favicon.svg` is `/favicon.svg`. They are copied into the build and, on both targets, answered before the app runs, so a public file at a route's URL is an error from `space gen`. Put files there that need a fixed URL (icons, `robots.txt`, images linked from elsewhere); import the rest from `app/assets/`, so they get hashed names.

## CSS

Plain CSS works as it is: Vite bundles each stylesheet entry and its `@import`s.

**Lightning CSS.** Set it as Vite's CSS transformer in `configs/vite.ts` to write nesting, custom media and `light-dark()`, lowered for the browsers you target. See `examples/lightningcss`.

```ts [configs/vite.ts]
export default defineConfig({
	css: {
		transformer: "lightningcss",
		lightningcss: {
			targets: { chrome: 109 << 16, firefox: 115 << 16, safari: 15 << 16 },
			drafts: { customMedia: true },
		},
	},
	build: { cssMinify: "lightningcss" },
	plugins: [space({ target: "bun" })],
});
```

**Tailwind.** Add its Vite plugin beside spacefn's, and import it from the stylesheet that holds your theme. Tailwind finds the classes in every file that isn't gitignored, so `app/`, `modules/` and `lib/` all count. Write class names out in full in components, so it sees them. See `examples/tailwind`.

```ts [configs/vite.ts]
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({ plugins: [tailwindcss(), space({ target: "bun" })] });
```

```css [lib/ui/theme.css]
@import "tailwindcss";

@theme {
	--color-brand-600: oklch(52% 0.2 265);
}
```

## Datastar

[Datastar](https://data-star.dev) adds behavior to server-rendered HTML with `data-*` attributes, and the server answers its requests by patching elements and signals (see [Pages](3-pages.md#live-updates-with-datastar)). These conventions keep the markup and the server in step; `examples/datastar` uses all of them.

**Components are functions from props to `html`**, in `modules/<feature>/views.ts`, or `lib/ui/` when every feature uses them. They take what they show and the URLs they call as props, not the page's `ctx`, so a live update can render them too:

```ts [modules/poll/views.ts]
export const results = (props: { readonly results: readonly Result[] }) =>
	html`<ol id="${results.id}">
		${props.results.map((result) => html`<li>${result.label}: ${result.percent}%</li>`)}
	</ol>`;
results.id = "poll-results";
```

**An element Datastar patches has a fixed `id`, exported beside its component**, as `results.id` above. Datastar morphs elements in by id, so the page's first render and every update use the same one.

**Signals live under the feature's name.** Declare them once, on the feature's root element, and read them as `$poll.choice`. Two features on one page then can't overwrite each other's:

```ts
html`<main data-signals="{poll: {choice: '', voted: ''}}">...</main>`;
```

**Actions are the page's actions.** `@get` and `@post` send every signal: a `get` action receives them as its input, and so does a `post` one, from the JSON body. Decode them with a Schema shaped like the signals, and answer with what to patch:

```ts
vote: action({
	input: Schema.Struct({ poll: Schema.Struct({ choice: Schema.Literals(["tabs", "spaces"]) }) }),
	handler: ({ poll }) =>
		Effect.andThen(
			Poll.vote(poll.choice),
			Datastar.sse([Datastar.patchSignals({ poll: { voted: poll.choice } })]),
		),
}),
```

```ts
html`<button data-on:click="$poll.choice = 'tabs'; @post(${js(props.vote)})">Tabs</button>`;
```

Put values into an expression with `js(value)`, not `'${value}'`. The browser unescapes attributes before Datastar runs them, so a quote in the value would end the string and run the rest as code. `js()` writes the value as a JavaScript literal that can't break out.

Outside `render`, where there's no `ctx`, `actionUrl("vote")` gives the same URL as `ctx.actions.vote.url`.

**Web components with Rocket.** For a reusable element with its own state and styles, Datastar's [Rocket](https://data-star.dev/reference/rocket) defines custom elements whose templates use Datastar attributes. Put each in `modules/<feature>/client/<name>.ts`, name it after the feature (`poll-meter`), and register it from an entry. Rocket is in beta and comes in the `datastar-rocket.js` bundle, which includes Datastar, so load it in place of `datastar.js`; check its license before you ship it. TypeScript has no types for an import from a URL, so declare that module once for the whole app, in `lib/types/rocket.d.ts` (`examples/datastar` has one).

```ts [modules/poll/client/poll-meter.ts]
import { rocket } from "https://cdn.jsdelivr.net/gh/starfederation/datastar@v1.0.5/bundles/datastar-rocket.js";

export const definePollMeter = () =>
	rocket("poll-meter", {
		props: ({ number, string }) => ({
			label: string.trim.default(""),
			value: number.clamp(0, 100).default(0),
		}),
		render: ({ html, props: { label, value } }) =>
			html`<span>${label}</span> <span>${value}%</span>`,
	});
```

The server renders `<poll-meter label="Tabs" value="40">`, and when a live update morphs new attributes in, the element renders again.
