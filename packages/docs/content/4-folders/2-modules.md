---
title: modules/
icon: puzzle
---

# modules/

One folder per feature: what it does, the queries and commands its pages run, how it looks, and its tests, side by side. `app/` files import from here and connect it to URLs, queues and schedules.

```txt
modules/
├── todos/
│   ├── todos.ts           what the feature does: Effects over the database and services
│   ├── api.ts             its queries and commands for Effect UI pages, which the browser imports
│   ├── api.server.ts      what they run on the server
│   ├── components.ts      its view helpers, used by the pages
│   ├── todos.css          its styles, imported by app/assets/site.css
│   ├── client/            its other browser code, such as web components
│   └── todos.test.ts      its tests
└── billing/
    ├── billing.ts
    ├── stripe.ts          a service only this feature uses
    └── billing.test.ts
```

Import it with `#modules/...`, declared in `package.json`:

```ts [app/routes/index.ts]
import { AddTodo, ListTodos } from "#modules/todos/api.ts";
```

## What goes in a feature

**Logic** is Effects over the generated databases and spacefn's services. Name them for what the feature does, not for the HTTP call that triggers them:

```ts [modules/todos/todos.ts]
import { Effect, Schema } from "effect";
import { Bus } from "spacefn";

import MainDb from "#space/db/main.ts";

export const TOPIC = "todos";
export const NewTodo = Schema.Struct({ title: Schema.NonEmptyString });

export const list = MainDb.listTodos();

/** Adds a todo, and tells every open page. */
export const add = ({ title }: typeof NewTodo.Type) =>
	MainDb.addTodo({ title }).pipe(Effect.andThen(Bus.publish(TOPIC, "changed")));
```

**Queries and Commands** are what its Pages run on the server. `api.ts` declares them, with their payloads, results, errors and `access`; the browser imports it too, so it holds nothing else. `api.server.ts` implements them by name with `Api.handle`, using the logic above, and only the server loads it:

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
	staleTime: "10 seconds",
});

export const AddTodo = Command.make("AddTodo", {
	payload: { title: Schema.NonEmptyString },
	access: "authenticated",
	invalidates: () => [ListTodos],
});
```

```ts [modules/todos/api.server.ts]
import { Api } from "spacefn";

import * as Todos from "./todos.ts";

export default Api.handle({ ListTodos: () => Todos.list, AddTodo: Todos.add });
```

See [Server Queries and Commands](../6-guides/4-frontend.md#queries-and-commands).

**Components** are functions of an Effect UI `h` and plain values, so more than one page can use them, and a test can render them alone:

```ts [modules/todos/components.ts]
import type { Html } from "effect/ui/html";

export const todoItem = <M>(
	h: Html.H<M>,
	todo: { readonly title: string; readonly done: boolean },
) => h.li.class(todo.done ? "done" : "").children(todo.title);
```

**Tests** sit next to the code, as `*.test.ts`; `npm test` finds them.

## Between features

A feature can use another's exported functions, but keep the arrows one way: if `billing` uses `accounts`, `accounts` doesn't use `billing`. Code that two features need and neither owns moves to [`lib/`](3-lib.md).

spacefn doesn't read this folder; it's a convention, not a rule. Read more in [Best practices](../3-best-practices.md).
