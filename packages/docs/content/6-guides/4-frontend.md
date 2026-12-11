---
icon: palette
---

# Frontend

This page covers what runs in the browser: pages, their data, forms, styles and scripts.

spacefn has two kinds of page, and an app can mix them:

- An [Effect UI page](#effect-ui) is rendered on the server, then runs in the browser. Pick it for screens people work in, such as the todo list.
- A [Datastar page](#datastar) is an Endpoint that answers HTML. A few `data-*` attributes make it live. Pick it for pages that are mostly content.

Vite bundles the rest of the browser code from `app/assets/`, and each page loads only what it uses. `examples/` in the spacefn repo, also in `node_modules/spacefn-docs/examples/`, has whole apps for Datastar, Tailwind and Lightning CSS.

## Effect UI

The Pages in `app/routes/` are one Effect UI app, which `space gen` writes to `.space/ui/`. A request for a Page's URL renders the app on the server, in the folder's middleware, with the state the browser picks up: the browser hydrates it, and a link to another Page changes the page in place. A link to an Endpoint loads it as usual.

Each Page gets a name from its path, in `AppRoute` from `#space/ui/routes.ts`: `todos/[id].ts` is `TodosId`, and `index.ts` is `Index`. Link to a Page with its `href()`, so a renamed file is a type error, not a broken link. A Page reads its path's params with `.params` (see [Pages](3-pages.md#params)):

```ts [app/routes/todos/[id].ts]
import { Schema } from "effect";
import { Page } from "spacefn/ui";

import { AppRoute } from "#space/ui/routes.ts";

export default Page.params({ id: Schema.FiniteFromString }).make({
	init: () => ({}),
	update: ($) => $.model,
	view: (h) =>
		h.main.children(
			h.h1.children(`Todo ${h.props.params.id}`),
			h.a.attr("href", AppRoute.Index.href()).children("All todos"),
		),
});
```

[Pages](3-pages.md#queries-and-commands) shows the full version, which loads the todo.

Effect UI needs `"exactOptionalPropertyTypes": true` in `configs/tsconfig.json`. Every Effect UI page loads `app/assets/site.*`, when there is one, before the app's own bundle. A page can also import its CSS like any browser module, and it goes into the app's bundle.

### The head

`app/head.ts` is the head every page starts from: its title, favicon and meta tags. spacefn writes `<html lang>` itself: the request's Locale when the App has [Lang files](13-i18n.md), else `en`, or the `HtmlHead.lang(...)` a head gives. A page adds its own with `head`, and its title goes through the `titleTemplate`. The browser keeps `<title>` and the tags current as it moves between pages:

```ts [app/head.ts]
import { Head } from "effect/ui";
import { HtmlHead } from "effect/ui/html";

export default [
	Head.title("Todos"),
	Head.titleTemplate((title) => (title === "Todos" ? title : `${title} · Todos`)),
	HtmlHead.link({ rel: "icon", href: "/favicon.svg", type: "image/svg+xml" }),
];
```

```ts [app/routes/todos/[id].ts]
import { Head } from "effect/ui";

export default Page.params({ id: Schema.FiniteFromString }).make({
	init: () => ({}),
	update: ($) => $.model,
	head: ({ props }) => [Head.title(`Todo ${props.params.id}`)], // "Todo 42 · Todos"
	view,
});
```

`head` gets the page's model, props and queries, so a title can show what the page shows. Run `space gen` after adding or removing `app/head.ts`.

### Queries and Commands

A Page reads data with a Query and changes it with a Command, made with `Query.make` and `Command.make` from `spacefn/ui`. Why not plain `fetch`? A Query or Command is typed at both ends, checks its `access` on the server, and caches and reloads its results for you.

Declare them in a module's `api.ts`, which the browser imports too, so it imports only `effect` and `spacefn/ui`, and implement them in the `api.server.ts` beside it. `space gen` finds the `*.server.ts` files in the code folders (`modules/`, `lib/`):

```ts [modules/todos/api.ts]
import { Schema } from "effect";
import { Command, Query } from "spacefn/ui";

export const Todo = Schema.Struct({
	id: Schema.Number,
	title: Schema.String,
	done: Schema.Boolean,
});

export const ListTodos = Query.make("ListTodos", {
	success: Schema.Array(Todo),
	access: "anyone",
	staleTime: "1 minute",
});

// Without `success`, a Command sends nothing back; `invalidates` loads the list again.
export const AddTodo = Command.make("AddTodo", {
	payload: { title: Schema.NonEmptyString },
	access: "anyone",
	invalidates: () => [ListTodos],
});
```

The `api.server.ts` file's default export is `Api.handle`, with one handler for each, which TypeScript checks. A handler gets the decoded payload and uses the app's services from `app/entry.ts`:

```ts [modules/todos/api.server.ts]
import { Api } from "spacefn";

import * as Todos from "./todos.ts";

export default Api.handle({
	ListTodos: () => Todos.list,
	AddTodo: Todos.add,
});
```

A Page lists its queries, which run on the server for the first render, and runs Commands from `update`: `$.run(AddTodo.make({ title }).pipe(Command.match({ onSuccess, onFailure })))`. In the browser each Query and Command is an `effect/rpc` call to `POST /__space/rpc`, and the server checks its `access` on every call. The app doesn't start when a declared Query or Command has no handler. Each declares its typed errors with `errors`; anything else a handler fails with is a defect, which the browser sees as one. Request middleware doesn't run around these calls, so a handler doesn't see services that middleware provides. [Pages](3-pages.md#queries-and-commands) has the rest.

`invalidates` loads the Queries again in the tab that ran the Command. Other open tabs see the change when they next load the Query. For a Query that every open tab keeps current, give it `refreshOn` with the Events that change it: see [Live Queries](3-pages.md#live-queries).

### Live validation

`Form.make(Command)` checks a form bound to a Command with the Schema the server decodes, in the browser, when a field is left. A field is required unless optional; each shows its Schema's message.

```ts [app/routes/register.ts]
const SignUpForm = Form.make(SignUp, {
	required: { email: "Enter an email address" },
	precheck: ["email"],
});
```

Fields are checked when they lose focus; `mode` changes that (see effect/ui's `Validation.Mode`). It is an effect/ui `Validation`: keep `SignUpForm.init(...)` in the Model, call `change` and `blur` from the inputs, and `SignUpForm.check(model.form, answer)` gives each field's result and the value to send.

What only the server knows, such as a taken email, it answers through the Command's precheck. `Command.make(name, { ..., precheck: true })` adds `SignUp.precheck`, a Query that validates the fields it's sent and never runs the handler. The server side checks them with the Command's Schema, then with the module's own check:

```ts [modules/users/api.server.ts]
SignUp: { handle: Users.signUp, precheck: Users.checkSignUp },
```

`checkSignUp` gets the fields that passed and answers `{ email: ["That email has an account already"] }`, or `{}`. The page asks it, debounced, once the `precheck` fields pass their own rules:

```ts
queries: {
	precheck: {
		query: SignUp.precheck,
		debounce: "300 millis",
		args: ({ model }) => SignUpForm.precheckArgs(model.form),
	},
},
```

A form's values are the payload's encoded types: a `Redacted` password is a string in the Model.

## Where browser code goes

The same split as the rest of the app (see [Conventions](../2-conventions.md#where-code-goes)):

```txt
my-app/
├── app/
│   ├── assets/
│   │   └── site.css         the entry on every page: @imports the stylesheets
│   └── public/              files served as they are at /
├── modules/
│   └── <feature>/
│       ├── client/          its other browser code, such as web components
│       └── <feature>.css    its styles
└── lib/
    └── ui/                  the UI kit: components, design tokens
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
import { html, type HtmlValue } from "spacefn/html";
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

`app/assets/todos.ts` defines the `<due-date>` element, so only the page that shows due dates loads it:

```ts [app/routes/todos/due.ts]
import { Effect } from "effect";
import { Endpoint } from "spacefn";
import { assets } from "spacefn/assets";

import { layout } from "#lib/ui/layout.ts";
import * as Todos from "#modules/todos/todos.ts";
import { todoList } from "#modules/todos/views.ts";

export default Endpoint.get({ access: "anyone" }).handle(() =>
	Effect.map(Todos.list, (todos) => layout("Due soon", todoList({ todos }), assets("todos"))),
);
```

In dev the tags point at the sources, after Vite's client and what plugins add to a page's head (React's refresh preamble, for one). In a build they point at the hashed files, with their CSS and preloads. A tag two entries share comes once. The names are typed: `assets("mian")` is a type error, and so is loading an entry that was deleted.

## Public files

Files in `app/public/` (`app/<name>/public/` with several Apps) are served as they are at `/`: `app/public/favicon.svg` is `/favicon.svg`. They are copied into the build and, on both Platforms, answered before the app runs, so a public file at a route's URL is an error from `space gen`. Put files there that need a fixed URL (icons, `robots.txt`, images linked from elsewhere); import the rest from `app/assets/`, so they get hashed names.

## CSS

Plain CSS works as it is: Vite bundles each stylesheet entry and its `@import`s.

For components and a Theme, load the [Kit](11-kit.md) first: `@import "spacefn/kit.css";`, then your `theme.css`.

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
	plugins: [space()],
});
```

**Tailwind.** Add its Vite plugin beside spacefn's, and import it from the stylesheet that holds your theme. Tailwind finds the classes in every file that isn't gitignored, so `app/`, `modules/` and `lib/` all count. Write class names out in full in components, so it sees them. See `examples/tailwind`.

```ts [configs/vite.ts]
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({ plugins: [tailwindcss(), space()] });
```

```css [lib/ui/theme.css]
@import "tailwindcss";

@theme {
	--color-brand-600: oklch(52% 0.2 265);
}
```

## Datastar

[Datastar](https://data-star.dev) adds behavior to server-rendered HTML with `data-*` attributes, and the server answers its requests by patching elements and signals (see [Pages](3-pages.md#live-updates)). The conventions below keep the markup and the server in step; `examples/datastar` uses all of them.

**Components are functions from props to `html`**, in `modules/<feature>/views.ts`, or `lib/ui/` when every feature uses them. They take what they show and the URLs they call as props, so a live update can render them too:

```ts [modules/todos/views.ts]
import { html, js } from "spacefn/html";

import type { Todo } from "./models.ts";

export const todoList = (props: { readonly todos: readonly Todo[] }) =>
	html`<ul id="${todoList.id}">
		${props.todos.map((todo) => html`<li>${todo.title}</li>`)}
	</ul>`;
todoList.id = "todo-list";
```

**An element Datastar patches has a fixed `id`, exported beside its component**, as `todoList.id` above. Datastar morphs elements in by id, so the page's first render and every update use the same one.

**Signals live under the feature's name.** Declare them once, on the feature's root element, and read them as `$todos.title`. Two features on one page then can't overwrite each other's:

```ts
html`<main data-signals="{todos: {title: ''}}">...</main>`;
```

**Each request is an Endpoint.** `@get` and `@post` send every signal: a `get` Endpoint receives them as its query, a `post` one as its JSON body. Decode them with a Schema shaped like the signals, and answer with what to patch:

```ts [app/routes/todos/add.ts]
import { Effect, Schema } from "effect";
import { Endpoint } from "spacefn";
import { Datastar } from "spacefn/datastar";

import * as Todos from "#modules/todos/todos.ts";
import { todoList } from "#modules/todos/views.ts";

const Signals = Schema.Struct({ todos: Schema.Struct({ title: Schema.NonEmptyString }) });

// Adds the todo, then patches in the new list and empties the title field.
export default Endpoint.post({ body: Signals, access: "anyone" }).handle(({ body }) =>
	Effect.gen(function* () {
		yield* Todos.add({ title: body.todos.title });
		const todos = yield* Todos.list;
		return yield* Datastar.sse([
			Datastar.patchElements(todoList({ todos })),
			Datastar.patchSignals({ todos: { title: "" } }),
		]);
	}),
);
```

The page passes the Endpoint's URL, `/todos/add`, to the component that calls it:

```ts [modules/todos/views.ts]
export const addForm = (props: { readonly add: string }) =>
	html`<form data-on:submit__prevent="@post(${js(props.add)})">
		<input data-bind:todos.title placeholder="What needs doing?" />
		<button>Add</button>
	</form>`;
```

Put values into an expression with `js(value)`, not `'${value}'`. The browser unescapes attributes before Datastar runs them, so a quote in the value would end the string and run the rest as code. `js()` writes the value as a JavaScript literal that can't break out.

**Web components with Rocket.** For a reusable element with its own state and styles, Datastar's [Rocket](https://data-star.dev/reference/rocket) defines custom elements whose templates use Datastar attributes. Put each in `modules/<feature>/client/<name>.ts`, name it after the feature (`todo-progress`), and register it from an entry. Rocket is in beta and comes in the `datastar-rocket.js` bundle, which includes Datastar, so load it in place of `datastar.js`; check its license before you ship it. TypeScript has no types for an import from a URL, so declare that module once for the whole app, in `lib/types/rocket.d.ts` (`examples/datastar` has one).

```ts [modules/todos/client/todo-progress.ts]
import { rocket } from "https://cdn.jsdelivr.net/gh/starfederation/datastar@v1.0.5/bundles/datastar-rocket.js";

export const defineTodoProgress = () =>
	rocket("todo-progress", {
		props: ({ number, string }) => ({
			label: string.trim.default(""),
			value: number.clamp(0, 100).default(0),
		}),
		render: ({ html, props: { label, value } }) =>
			html`<span>${label}</span> <span>${value}%</span>`,
	});
```

The server renders `<todo-progress label="Done" value="40">`, and when a live update morphs new attributes in, the element renders again.
