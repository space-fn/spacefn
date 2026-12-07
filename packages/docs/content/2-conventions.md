---
icon: list-tree
---

# Conventions

A spacefn app is a folder. Where a file sits tells spacefn what it is, so you write very little configuration: a file in `app/routes/todos/` answers `/todos`, and a file in `database/main/queries/` becomes a typed function.

spacefn reads the folder **without running your code**, and writes the wiring into `.space/`. `space gen` does this once; `space dev` does it again on every save. Because nothing runs, generation is fast, and a mistake such as two files for the same URL is reported with its file name before the app starts.

## The folders

```txt
my-app/
├── infra/                   what the app is made of
│   ├── app.ts               the Stack: the Apps, what each uses, the Platform
│   └── env.ts, db.ts, ...   Resources: env variables, databases, queues, buckets
├── app/                     what spacefn reads, and only wiring
│   ├── entry.ts             what runs around everything      → The entry
│   ├── head.ts              the <head> every page starts from
│   ├── routes/              pages and HTTP endpoints, by URL  → Pages, Routes
│   ├── assets/              browser scripts and styles         → Frontend
│   ├── public/              files served as they are, at /
│   ├── durable-objects/     Durable Object classes             (Cloudflare only)
│   └── workflows/           Workflow classes                   (Cloudflare only)
├── database/<name>/         one database: migrations/, queries/, seed.ts
├── modules/<feature>/       one feature: logic, Models, Queries and Commands, tests
├── lib/                     code features share: UI pieces, helpers, services
├── console/                 the app's own commands: console/a/b.ts is `space a:b`
├── docs/                    the app's own docs
├── configs/                 Vite, Vitest, TypeScript (and Dockerfile on Node)
└── .space/                  generated: never edit or commit it
```

[Folders](4-folders/index.md) has a page for each of these, with what goes in it and an example.

Only `infra/`, `app/` and `database/` have rules spacefn checks. `modules/` and `lib/` are a layout, not a rule: spacefn only looks in them for `*.server.ts` files. But the docs, the new app and the examples all use it, so every example applies to your app as is.

## Where code goes

Code goes in one of three places, and imports run one way: `app/` → `modules/` → `lib/`.

| Folder               | Holds                                                                   | Imports                |
| -------------------- | ----------------------------------------------------------------------- | ---------------------- |
| `app/`               | Wiring: which function answers which URL, which Job runs, which service | `modules/`, `lib/`     |
| `modules/<feature>/` | One feature: what it does with the database and services, its tests     | `lib/`, other features |
| `lib/`               | What several features share and none owns: UI pieces, formatting        | nothing of the app's   |

Why split it this way? Because each kind of code then has one place to look. When a page misbehaves, its file in `app/routes/` shows in a few lines which functions it calls, and those functions are in the feature's folder, with their tests. Deleting a feature is deleting its folder and the `app/` files that point at it.

Here is the todo list from the new app, split across those places. The page file only says what is connected:

```ts [app/routes/index.ts]
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, UiSchema } from "effect/ui";
import { Page } from "spacefn/ui";

import { AddTodo, ListTodos } from "#modules/todos/api.ts";

const Message = UiSchema.TaggedEnum({ UpdatedTitle: { value: Schema.String }, SubmittedTodo: {} });

export default Page.access("anyone")
	.model(Schema.Struct({ title: Schema.String }))
	.message(Message)
	.queries({ todos: { query: ListTodos, args: () => ({}) } })
	.make({
		init: () => ({ title: "" }),
		update: {
			UpdatedTitle: ($, { value }) => $.set({ title: value }),
			SubmittedTodo: ($) =>
				$.set({ title: "" }).run(
					AddTodo.make({ title: $.model.title }).pipe(
						Command.match({ onSuccess: () => Component.noop, onFailure: () => Component.noop }),
					),
				),
		},
		view: (h, { title }) =>
			h.main.children(
				h.form.on("submit", Message.SubmittedTodo()).children(
					h.input.value(title).on("input", ({ value }) => Message.UpdatedTitle({ value })),
					h.button.attr("type", "submit").children("Add"),
				),
				AsyncResult.match(h.queries.todos, {
					onInitial: () => h.p.children("Loading…"),
					onFailure: () => h.p.children("Couldn't load the todos."),
					onSuccess: ({ value }) =>
						h.ul.children(...value.map((todo) => h.li.children(todo.title))),
				}),
			),
	});
```

The feature declares what the page may ask the server for. The browser imports this file too, so it holds only schemas and names:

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
	staleTime: "5 seconds",
});

export const AddTodo = Command.make("AddTodo", {
	payload: { title: Schema.NonEmptyString },
	access: "anyone",
	invalidates: () => [ListTodos],
});
```

`api.server.ts`, beside it, says what each one runs on the server. Only the server loads it:

```ts [modules/todos/api.server.ts]
import { Api } from "spacefn";

import * as Todos from "./todos.ts";

export default Api.handle({ ListTodos: () => Todos.list, AddTodo: Todos.add });
```

And the feature's logic is plain Effects over the database, named in the feature's words:

```ts [modules/todos/todos.ts]
import { Todo } from "./models.ts";

export const list = Todo.query().orderBy(Todo.id.asc()).get();

export const add = ({ title }: { readonly title: string }) => Todo.create({ title, done: false });
```

See [Server queries and commands](6-guides/4-frontend.md#queries-and-commands) for how the page and the server talk.

## Route files

In `app/routes/`, a file's path is its URL:

| File                 | URL          | Notes                                              |
| -------------------- | ------------ | -------------------------------------------------- |
| `index.ts`           | `/`          | `index` is the folder's own URL                    |
| `about.ts`           | `/about`     |                                                    |
| `todos/index.ts`     | `/todos`     |                                                    |
| `todos/[id].ts`      | `/todos/:id` | one segment, bound with `.params`                  |
| `files/[...path].ts` | `/files/*`   | the rest of the path, as the param `path`          |
| `(admin)/users.ts`   | `/users`     | a `(group)` folder organizes files without a URL   |
| `debug.dev.ts`       | `/debug`     | only under `space dev`; `name.prod.ts` only builds |

A few rules, each checked by `space gen`:

- **Param names are identifiers:** `[userId]`, not `[user-id]`. The router reads `-` as a separator.
- **A catch-all is the last segment:** `files/[...path].ts`, not `[...path]/raw.ts`.
- **One file per URL shape.** `todos/[id].ts` and `todos/[slug].ts` both answer `/todos/:x`, so they are an error (`ROUTE_DUP`).
- **Static names stay plain:** letters, digits and `. _ ~ @ + -`. No spaces or `:`.

When two files could match a URL, the most specific wins: a static segment beats `[param]`, which beats `[...rest]`. So `todos/new.ts` answers `/todos/new`, and `todos/[id].ts` answers every other `/todos/...`.

### Page or Endpoint?

Every route file has one default export. What it is decides how the URL is served:

- **A `Page`** (from `spacefn/ui`) is an Effect UI page. The server renders it, and the browser takes over and moves between pages without a full reload.
- **An `Endpoint`** (from `spacefn`) answers one HTTP method: an API, a webhook, a Datastar page. Export an array to answer several methods from one file.

```ts [app/routes/todos/[id].ts]
import { Schema } from "effect";
import { Endpoint } from "spacefn";

import * as Todos from "#modules/todos/todos.ts";

// GET /todos/42 answers the todo as JSON; /todos/abc is a 404, because "abc" isn't a number.
const params = { id: Schema.FiniteFromString };

export default [
	Endpoint.get({ params, access: "anyone" }).handle(({ params }) => Todos.find(params.id)),
	Endpoint.delete({ params, access: "authenticated" }).handle(({ params }) =>
		Todos.remove(params.id),
	),
];
```

> [!IMPORTANT] How spacefn tells them apart
> spacefn doesn't run the file to find out. A route file that imports from `spacefn/ui` or `effect/ui` is a **Page**; any other is an **Endpoint** file. So an Endpoint file must not import from those two. Exporting anything else, or two Endpoints for the same method, is a `ROUTE_EXPORT` error that names the file.

## Special files

- **`_` means private.** A file or folder whose name starts with `_` is never a route, a migration or a query: `app/routes/_shared.ts`. Most such code belongs in `modules/` or `lib/` instead. The one exception is `_middleware.ts`.
- **`_middleware.ts`** wraps every request to its folder and the folders below it. The one directly in `app/routes/` wraps every request, even a 404. See [Middleware](6-guides/2-routes.md#middleware).
- **Tests sit beside their code.** `*.test.ts` and `*.spec.ts` are never routes, so `app/routes/counter.test.ts` can test `counter.ts`.
- **Dev-only and prod-only files.** `debug.dev.ts` exists only under `space dev`; `banner.prod.ts` only in builds and deploys. Use it for a page that shows test data or seeds a user.

```ts [app/routes/admin/_middleware.ts]
import { Effect } from "effect";
import { HttpServerResponse } from "effect/http";
import { middleware } from "spacefn";

// Every page and Endpoint under /admin refuses to be shown in a frame.
export default middleware((next) =>
	Effect.map(next, HttpServerResponse.setHeader("x-frame-options", "DENY")),
);
```

You don't need a middleware for cross-site form posts: every App refuses them already (see [CSRF](6-guides/2-routes.md#csrf)).

## Things that aren't files in `app/`

Some parts of an app are classes or values in its modules, and `app/entry.ts` lists them:

- **Jobs** (`Job.Class`) run in the background, on a queue that `infra/` declares, such as `Queue.make("emails")`. The entry lists them in `jobs`.
- **Events** (`Event.Class`) are things that happened; the entry wires them to listeners in `listen`.
- **The schedule**, such as `Schedule.dailyAt("03:00").run(...)`, is in the entry's `schedule`.

See [Jobs, Events and the schedule](6-guides/7-jobs.md).

## Imports

Imports from the app's root use [subpath imports](https://nodejs.org/api/packages.html#subpath-imports), declared in `package.json`. Node, TypeScript, Vite, Vitest and Bun all read them, so there is no path alias to configure anywhere else:

```json [package.json]
{
	"imports": {
		"#infra/*": "./infra/*",
		"#lib/*": "./lib/*",
		"#modules/*": "./modules/*",
		"#space/*": "./.space/*"
	}
}
```

```ts [modules/todos/todos.ts]
import { Greeting } from "#infra/env.ts"; // a Resource from infra/
import { formatDate } from "#lib/format.ts"; // shared code
import MainDb from "#space/db/main.ts"; // the generated database for database/main/

import { Todo } from "./models.ts"; // inside the feature: a relative import
```

- `#space/db/<name>.ts` is the generated database for `database/<name>/`.
- `#infra/...` is a Resource, such as `Greeting` or `Main`.
- `#modules/...` and `#lib/...` are your own code. Add a line for another folder if you need one, such as `"#ui/*": "./src/ui/*"`.
- `spacefn/assets` gives `assets("site", ...)`, the `<script>` and `<link>` tags of `app/assets/` entries, for a Datastar page (see [Frontend](6-guides/4-frontend.md#loading-entries)). The Vite plugin provides it.

Inside a folder, import with a relative path and the `.ts` extension.
