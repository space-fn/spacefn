---
title: modules/
icon: puzzle
---

# modules/

`modules/` holds one folder per feature. Everything about the feature sits side by side: what it does, its Models, the Queries and Commands its pages run, its view helpers, its styles and its tests. `app/` files import from here and connect it to URLs, queues and the schedule.

Why one folder per feature? Because then you find all of it in one place, and deleting the folder, with the `app/` files that point at it, removes the feature.

```txt
modules/
├── todos/
│   ├── todos.ts           what the feature does: Effects over the database and services
│   ├── models.ts          its Models: Todo, one row of the todos table
│   ├── api.ts             its Queries and Commands, which the browser imports too
│   ├── api.server.ts      what they run on the server
│   ├── jobs.ts            its Jobs, such as CompleteTodo
│   ├── components.ts      view helpers its pages share
│   ├── todos.css          its styles, imported by app/assets/site.css
│   ├── client/            its other browser code, such as a custom element
│   └── todos.test.ts      its tests
└── billing/
    ├── billing.ts
    ├── stripe.ts          a service only this feature uses
    └── billing.test.ts
```

Only `*.server.ts` files mean something to spacefn. The other names are a habit: name the files as you like.

`space make:scaffold` writes a module like this for a new Model, with its Policy, Pages and test, to start from. See [Scaffold](../7-reference/2-cli.md#scaffold).

Import a feature with `#modules/...`, which `package.json` declares:

```ts [app/routes/index.ts]
import { AddTodo, ListTodos } from "#modules/todos/api.ts";
```

## The logic

A feature's logic is Effects over its Models, the generated databases and spacefn's services. Name each one for what it does in the app, not for the HTTP call that runs it: then an Endpoint, a Command, a Job and a test can all call it.

```ts [modules/todos/todos.ts]
import { Effect, Schema } from "effect";
import { Bus } from "spacefn";

import { Todo } from "./models.ts";

/** What open pages listen on for changes to the list. */
export const TodosChanged = Bus.make("todos", { message: Schema.Literal("changed") });

export const NewTodo = Schema.Struct({ title: Schema.NonEmptyString });

export const list = Todo.query().orderBy(Todo.id.asc()).get();

/** Adds a todo, then tells every open page that the list changed. */
export const add = ({ title }: typeof NewTodo.Type) =>
	Todo.create({ title, done: false }).pipe(Effect.tap(() => TodosChanged.publish("changed")));
```

`Effect.tap` runs the publish after the insert and keeps the new todo as the result. See [Database](../6-guides/5-database.md) for Models, and [Services](../6-guides/6-services.md) for the Bus.

## Queries and Commands

An Effect UI page asks the server for data with a **Query** and changes it with a **Command**. The feature declares them in `api.ts`, with their payloads, results and who may call them (`access`):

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
	// After it succeeds, pages showing ListTodos load it again.
	invalidates: () => [ListTodos],
});
```

The browser imports `api.ts` too, so it holds only schemas and names: nothing that touches the database.

`api.server.ts`, beside it, says what each one runs. It is loaded on the server only:

```ts [modules/todos/api.server.ts]
import { Api } from "spacefn";

import * as Todos from "./todos.ts";

export default Api.handle({ ListTodos: () => Todos.list, AddTodo: Todos.add });
```

`space gen` finds every `*.server.ts` in the folders `package.json` declares, such as `modules/` and `lib/`, and pairs it with the file of the same name beside it: `api.server.ts` with `api.ts`. One with no such file is an `API_SHARED_MISSING` error. See [Server queries and commands](../6-guides/4-frontend.md#queries-and-commands).

## Components

A component is a function of a page's `h` and plain values. More than one page can use it, and a test can draw it alone:

```ts [modules/todos/components.ts]
import type { Html } from "effect/ui/html";

/** One row of the list: its title, struck through once it's done. */
export const todoItem = <M>(
	h: Html.H<M>,
	todo: { readonly title: string; readonly done: boolean },
) => h.li.class(todo.done ? "done" : "").children(todo.title);
```

A page calls it like any element: `h.ul.children(...todos.map((todo) => todoItem(h, todo)))`.

## Tests

Tests sit next to the code they test, as `*.test.ts`. The new app's `test` script runs them all with Vitest. See [Testing](../6-guides/9-testing.md).

## Between features

A feature can use another's exported functions. Keep the arrows one way: if `billing` uses `accounts`, then `accounts` doesn't use `billing`. When two features need the same thing and neither owns it, move it to [`lib/`](3-lib.md).

Apart from `*.server.ts` files, spacefn doesn't check how you lay out this folder. The docs, the new app and the examples all use this layout; see [Best practices](../3-best-practices.md).
