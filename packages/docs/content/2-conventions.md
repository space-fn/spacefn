---
icon: list-tree
---

# Conventions

An app is a folder. spacefn reads it (without running your code) and writes the wiring into `.space/`: `space gen` does it once, `space dev` on every change.

```txt
my-app/
├── infra/
│   ├── app.ts               the Stack: Apps and Platform → Infrastructure
│   └── env.ts, db.ts, ...   Resources: variables, databases, queues
├── app/
│   ├── entry.ts             what runs with the rest      → The entry
│   ├── routes/              pages and HTTP endpoints     → Pages, Routes
│   ├── db/<name>/           migrations/ and queries/     → Database
│   ├── assets/              browser scripts and styles   → Frontend
│   ├── durable-objects/     Durable Object classes       (Cloudflare only)
│   └── workflows/           Workflow classes             (Cloudflare only)
├── modules/<feature>/       a feature's code: logic, queries and commands, components, tests
├── lib/                     code features share: UI kit, design tokens, helpers
├── public/                  files served as they are at /  → Frontend
├── configs/
│   ├── vite.ts, vitest.ts, tsconfig.json
│   └── Dockerfile           on Node
└── .space/                  generated
```

[Folders](4-folders/index.md) has a page for each of these, with what goes in it and an example.

Each convention file has one default export, made with a helper: a `Page`, an `Endpoint` or `middleware(...)`. Exporting something else is an error that names the file.

## Where code goes

`app/` is what spacefn reads, so keep it to wiring: a file there connects code from `modules/` and `lib/` to a URL, a queue or the entry, and has no logic or markup of its own. The code itself goes in two folders:

- **`modules/<feature>/`**, one folder per feature: what it does (Effects over the databases and services), the Queries and Commands its Pages run, its components and its tests. `modules/todos/`, `modules/billing/`.
- **`lib/`** for what features share and that belongs to none of them: a UI kit with its design tokens, formatting and auth helpers. `lib/` doesn't import `modules/`.

spacefn doesn't enforce this; it's the layout the docs, the new app and the examples use, so each kind of code has one place to look. A page file then reads as a list of what's connected:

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

```ts [modules/todos/api.server.ts]
import { Api } from "spacefn";

import * as Todos from "./todos.ts";

export default Api.handle({ ListTodos: () => Todos.list, AddTodo: Todos.add });
```

```ts [modules/todos/todos.ts]
import MainDb from "#space/db/main.ts";

export const list = MainDb.listTodos();

export const add = ({ title }: { readonly title: string }) => MainDb.addTodo({ title });
```

`api.ts` only declares the Queries and Commands, because the browser imports it too. `api.server.ts` beside it implements them with `Api.handle`, by name, and only the server loads it. See [Server queries and commands](6-guides/4-frontend.md#queries-and-commands).

## File names

In `app/routes/`, the path of a file is its URL. Its export decides what it is: a `Page` is rendered by the server and hydrated by the browser, an `Endpoint` answers one HTTP method.

| File                 | URL                                         |
| -------------------- | ------------------------------------------- |
| `index.ts`           | `/`                                         |
| `about.ts`           | `/about`                                    |
| `todos/index.ts`     | `/todos`                                    |
| `todos/[id].ts`      | `/todos/:id`, bound with `.params`          |
| `files/[...path].ts` | `/files/*`, the rest of the path as `path`  |
| `(admin)/users.ts`   | `/users`: a `(group)` folder only organizes |

Parameter names must be identifiers (`[userId]`, not `[user-id]`). Two files for the same URL shape, such as `[id].ts` and `[slug].ts`, are an error.

- **Private files:** a file or folder starting with `_` is never a Page, Endpoint or job, such as `app/routes/_shared.ts`. Most such code belongs in `modules/` or `lib/` instead.
- **Tests:** `*.test.ts` and `*.spec.ts` files are skipped too, so tests sit next to what they test.
- **Dev-only and prod-only files:** `debug.dev.ts` exists only in `space dev`, `banner.prod.ts` only in builds and deploys.
- **Middleware:** `_middleware.ts` in `app/routes/` wraps every request; in a folder below, it wraps that folder's pages and routes. See [Routes](6-guides/2-routes.md#middleware).
- **Jobs and Events** are classes in their module, `Job.Class` and `Event.Class`; a Job runs on a queue, a Resource in `infra/` (`Queue.make("emails")`). `app/entry.ts` lists the Jobs in `jobs`, the listeners in `listen` and the scheduled tasks in `schedule`.

## Imports

Imports from the app root are [subpath imports](https://nodejs.org/api/packages.html#subpath-imports), declared in `package.json`. Node, TypeScript, Vite, Vitest and Bun all read them, so nothing else needs configuring:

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

- `#space/db/<name>.ts` is the generated database for `database/<name>/`.
- `#infra/env.ts` and the rest of `infra/` are the Resources, such as `Greeting`.
- `#modules/...` and `#lib/...` are your own code. Add a line for another folder, such as `"#ui/*": "./src/ui/*"`.
- `spacefn/assets` gives `assets("main", ...)`, the `<script>` and `<link>` tags of `app/assets/` entries (see [Frontend](6-guides/4-frontend.md#loading-entries)). The Vite plugin provides it.

Use relative imports with the `.ts` extension inside a folder.
