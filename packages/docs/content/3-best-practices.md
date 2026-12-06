---
icon: bulb
---

# Best practices

These are habits that keep a spacefn app easy to change as it grows. spacefn doesn't enforce them. But the docs, the new app and the examples all follow them, so if you do too, every example fits your app as it is.

The examples continue the todo app from [Getting started](1-getting-started.md).

## Keep `app/` to wiring

A file in `app/` connects code to something outside: a URL, a queue, the schedule. Why keep it thin? Because then you can read in a few lines what a URL does, and the real work sits in one place where a Command, a Job and a test can all reach it.

So an `app/` file reads the input, calls a function from a module, and returns the result. When it starts to hold logic of its own, move that logic into the feature's module.

```ts [app/routes/todos/[id].ts]
import { Schema } from "effect";
import { Endpoint } from "spacefn";

import * as Todos from "#modules/todos/todos.ts";

// The Endpoint says what's connected; Todos.find does the work.
export default Endpoint.get({ params: { id: Schema.FiniteFromString }, access: "anyone" }).handle(
	({ params }) => Todos.find(params.id),
);
```

```ts [modules/todos/todos.ts]
import { Todo } from "./models.ts";

/** One todo, or a 404 when there is none with this id. */
export const find = (id: number) => Todo.findOrFail(id);
```

## One folder per feature

Put everything about a feature in `modules/<feature>/`: its logic, its Models, its Queries and Commands, its styles and its tests. Then deleting the folder, and the `app/` files that point at it, removes the feature.

Code that several features share, and none owns, goes in `lib/`. `lib/` never imports from `modules/`, so imports run one way: `app/` → `modules/` → `lib/`.

When two features need the same thing, move it to `lib/`. Don't have each feature import the other: that ties them together, so neither can change or go alone.

## Name what the feature does

Name exported functions for what they mean in the app, not for HTTP: `Todos.add`, `Todos.clearDone`, `Sessions.deleteExpired`. A Command, an Endpoint, a Job and a scheduled task can then all call the same function, and the name still fits each of them.

## Pages only wire

A page in `app/routes/` holds its model, its messages and its view. It runs the Queries and Commands that its feature declares in `modules/<feature>/api.ts`, and the feature's functions do the work on the server.

When several pages draw the same piece of UI, put it in a function in `lib/ui/`. It takes the page's `h` and plain values, and returns the element:

```ts [lib/ui/card.ts]
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

/** A bordered box around a page's content. */
export const card = <M, C extends View.Children<M>>(h: Html.H<M>, children: C) =>
	h.article.class("card").children(children);
```

A page calls it like any element: `card(h, [h.h2.children("Today"), list])`.

Keep what only the server can decide, such as whether a title is taken, in the Command. Fail it with a typed error, and let the page turn that into a message.

## Decode at the edge

Read every input through a Schema where it enters the app: a Command's payload, an Endpoint's `params`, `query` and `body`, a Job's payload. A bad value is refused right there, with a `400` (or a `404` for a param). Inside the module, every value already has the right type, so the code never checks it again.

Keep the schema in the module, next to the function that takes it, and have the `app/` file use it:

```ts [modules/todos/todos.ts]
import { Schema } from "effect";

/** What adding a todo takes: a title of 1 to 200 characters. */
export const NewTodo = Schema.Struct({
	title: Schema.String.pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(200))),
});
```

```ts [app/routes/api/todos.ts]
import { Endpoint } from "spacefn";

import * as Todos from "#modules/todos/todos.ts";

// A body without a title, or with a 300-character one, is a 400 before Todos.add runs.
export default Endpoint.post({ body: Todos.NewTodo, access: "anyone" }).handle(({ body }) =>
	Todos.add(body),
);
```

## Fail with typed errors

An Effect says in its type how it can fail. Use that:

- For what a client should see, fail with spacefn's errors: `NotFound` is a `404`, `Forbidden` a `403`, `Conflict` a `409`. See [Routes](6-guides/2-routes.md#errors).
- For the rest, define your own tagged error. It names the problem in the feature's words, and the caller decides what it means.

Don't `throw`. A thrown exception is a defect: spacefn logs it and answers an opaque `500`, because it can't know what went wrong.

Here `Todos.add` refuses a title that's already used, with its own error:

```ts [modules/todos/todos.ts]
import { Effect, Option, Schema } from "effect";

import { Todo } from "./models.ts";

/** Two todos can't have the same title. */
export class TitleTaken extends Schema.TaggedError<TitleTaken>()("TitleTaken", {
	title: Schema.String,
}) {}

export const add = ({ title }: typeof NewTodo.Type) =>
	Effect.gen(function* () {
		const same = yield* Todo.query().where(Todo.title.eq(title)).first();
		if (Option.isSome(same)) return yield* new TitleTaken({ title });
		return yield* Todo.create({ title, done: false });
	});
```

The Endpoint knows it speaks HTTP, so it turns `TitleTaken` into a `409` with `Effect.catchTag`. Handle a failure where you can do something about it, and leave the rest to fail:

```ts [app/routes/api/todos.ts]
import { Effect } from "effect";
import { Conflict, Endpoint } from "spacefn";

import * as Todos from "#modules/todos/todos.ts";

export default Endpoint.post({ body: Todos.NewTodo, access: "anyone" }).handle(({ body }) =>
	Todos.add(body).pipe(
		Effect.catchTag("TitleTaken", ({ title }) =>
			Effect.fail(new Conflict({ message: `There is a todo called "${title}" already` })),
		),
	),
);
```

## Keep data in Models, and SQL in files

- **One table's rows:** read and write them through its Model, such as `Todo.query()`, `Todo.create(...)` and `todo.update(...)`.
- **What a Model can't say** (a join, an aggregate, an update that must be one statement): write it in a file in `database/<name>/queries/`. `space gen` checks it against your migrations and gives it types, like `MainDb.clearDone()` in [Getting started](1-getting-started.md#write-the-sql).
- **A query that really is built at runtime:** only then reach for `` sql`...` ``.

Migrations only move forward. Never edit one that has already run somewhere; add a new one that makes the change. See [Database](6-guides/5-database.md).

## Make jobs safe to run twice

A queue delivers each Job at least once, and retries one that fails. So a Job can run twice. Write it so the second run does no harm:

- **Set a value, don't flip it.** `done: true` is safe to repeat; "toggle done" is not.
- **Check whether the work is done** before you do it, and skip it if so.
- **Insert with `INSERT ... ON CONFLICT DO NOTHING`** in a SQL file, so a second insert is a no-op.

```ts [modules/todos/jobs.ts]
import { Job, Model } from "spacefn";

import { Todos } from "#infra/queues.ts";

import { Todo } from "./models.ts";

/** Marks a todo done. Safe to run twice: it sets `done`, it doesn't flip it. */
export class CompleteTodo extends Job.Class<CompleteTodo>("CompleteTodo")(
	{ todo: Model.ref(Todo) },
	{ queue: Todos },
	({ todo }) => todo.update({ done: true }),
) {}
```

The schedule is safer: each scheduled task runs once per minute it's due, even with several servers, and a run never overlaps the one before it. It can still fail halfway, so the same advice helps there too. See [Jobs, Events and the schedule](6-guides/7-jobs.md).

## Configure through `infra/env.ts`

Declare every variable the app reads in `infra/env.ts`, with its type, and list it in the App's `uses` in `infra/app.ts`. Read it with `yield*`:

```ts [infra/env.ts]
import { Env } from "spacefn";

export const Greeting = Env.string("GREETING", { default: "Hello from spacefn" });
// A secret stays out of logs, and becomes a secret on deploy.
export const ResendKey = Env.secret("RESEND_API_KEY");
```

```ts [modules/todos/todos.ts]
import { Effect } from "effect";

import { Greeting } from "#infra/env.ts";

export const greeting = Effect.gen(function* () {
	return yield* Greeting;
});
```

Don't read `process.env`. Nothing checks it, it isn't there the same way on every Platform, and a deploy doesn't know to set it. A missing `Env` variable fails at boot, with its name. See [Configuration](7-reference/1-config.md).

## Load only what a page uses

Every Effect UI page loads `app/assets/site.*`, so keep it to what every page needs: the base styles, and the styles of features most pages show. Code that one component needs is imported by that component, and Vite bundles it with the pages that use it. See [Frontend](6-guides/4-frontend.md).

## Test through the app

Test a feature the way it's used. `testApp(Web)` starts the App from `infra/app.ts` in memory, with its real routes, pages, Queries and Commands, on a fresh database. `fetch` and `rpc` drive it like a browser would:

```ts [modules/todos/api.test.ts]
import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit } from "effect";
import { testApp } from "spacefn/testing";

import { Web } from "#infra/app.ts";

import { AddTodo, ListTodos } from "./api.ts";

describe("todos api", () => {
	it.effect("lists a todo once it's added", () =>
		Effect.gen(function* () {
			const app = yield* testApp(Web);
			yield* app.rpc(AddTodo, { title: "Write docs" });
			const todos = yield* app.rpc(ListTodos);
			expect(Exit.isSuccess(todos) && todos.value.map((todo) => todo.title)).toEqual([
				"Write docs",
			]);
		}),
	);
});
```

Test a module's functions directly, with `app.run(...)`, when the logic has cases a page can't easily reach. Keep each test next to the code it tests. See [Testing](6-guides/9-testing.md).

## Don't touch what's generated

`.space/` is written again from your folders on every change. When something in it looks wrong, the cause is in `app/`, `database/`, `infra/` or `configs/`, and `space gen` names the file. Never edit `.space/`, and never commit it.
