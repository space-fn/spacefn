---
icon: flag
---

# Getting started

This page takes you from nothing to a running app, then walks you through one small change end to end. It takes about ten minutes.

## Before you start

You need:

- **[Bun](https://bun.sh).** The app and the `space` CLI run on it.

That's all: locally, the database is PGlite and the queues and cache live in memory, so there is no server to install. Inside an app, `bun space check` checks what you have and says what to install.

## Create an app

```sh
bun create spacefn my-app
```

It asks two questions:

1. **Where does the app run?** **Bun**, deployed to [Laravel Cloud](5-deployment/1-laravel-cloud.md) or any host that runs Bun, with Postgres, Redis and object storage; or **Cloudflare** Workers, with D1, KV, R2, Queues and Durable Objects. Pass `--platform bun` or `--platform cloudflare` to skip the question. These docs follow a Bun app; a Cloudflare one has its own [section](8-cloudflare/index.md).
2. **Add oxlint and oxfmt?** Say yes to get `bun run lint`, `bun run fmt` and `bun run check`. Pass `--lint` or `--no-lint` to skip the question.

Then install and start it:

```sh
cd my-app
cp .env.example .env
bun install
bun run dev
```

`bun install` also runs `space gen`, which writes the generated code into `.space/`. `bun run dev` prints a URL. Open it.

The new app is a small todo list. It has a page with a form, a `todos` table in Postgres (PGlite, until you set `DATABASE_URL`), and a list that updates when you add or tick a todo. There is also a counter page at `/counter`. The rest of these docs build on this same todo app, so it's worth keeping it open.

## What's in it

The folder layout is the framework. Where a file sits says what it is, so you rarely write configuration.

```txt
my-app/
├── config/
│   ├── env.ts                  the env variables the app reads (GREETING)
│   └── db.ts                   the database, main
├── app/
│   ├── entry.ts                what runs around everything: services, middleware, onError
│   ├── head.ts                 the <head> every page starts from: lang, title, favicon
│   ├── theme.css               the Kit's colors and radius for this app
│   ├── routes/
│   │   ├── index.ts            the page at /: the todo list
│   │   ├── counter.ts          the page at /counter: state in the browser only
│   │   └── counter.test.ts     its test, skipped as a route
│   ├── assets/
│   │   └── site.css            the stylesheet every page loads
│   └── public/
│       └── favicon.svg         served as is, at /favicon.svg
├── database/
│   └── main/
│       ├── migrations/         the schema, written in TypeScript
│       └── queries/            SQL a Model can't say, one query per file, typed for you
├── console/
│   └── todos/add.ts            a command of the app's own: bun space todos:add
├── modules/
│   └── todos/
│       ├── models.ts           Todo: one row of the todos table
│       ├── todos.ts            what the app does with todos: list, add, toggle
│       ├── api.ts              the page's Queries and Commands, declared
│       ├── api.server.ts       what they run on the server
│       ├── todos.css           the list's styles
│       └── todos.test.ts       the feature, tested in memory
├── lib/
│   └── ui/
│       └── base.css            styles every feature shares
├── docs/
│   └── index.md                your app's own docs, in the same reader as these
├── configs/
│   ├── vite.ts                 the Vite config, with spacefn's plugin
│   ├── vitest.ts               the test config
│   └── tsconfig.json
├── .env.example                copy it to .env
├── AGENTS.md                   notes for coding agents
└── .space/                     generated: never edit or commit it
```

Four folders do most of the work:

- **`config/`** says what the app is made of: its variables and databases. The app uses everything it exports.
- **`app/`** is what spacefn reads. A file in `app/routes/` is a URL. Keep these files short: they only connect code to a URL.
- **`modules/<feature>/`** holds the code of one feature: its logic, its data and its tests.
- **`database/<name>/`** holds one database: its migrations and its SQL.

Add a file to `app/routes/` and a new URL exists. Add a `.sql` file to `database/main/queries/` and a typed function for it appears on `MainDb`. `bun run dev` regenerates `.space/` as you save, so your editor sees the change straight away. [Conventions](2-conventions.md) has all the rules.

## Your first change

Let's add a **Clear done** button that deletes every finished todo. It touches each layer once, so it's a good tour. You will:

<div class="steps">

### Write the SQL

Add a file to `database/main/queries/`. Its name becomes the function's name: `clear-done.sql` is `MainDb.clearDone()`.

```sql [database/main/queries/clear-done.sql]
DELETE FROM todos WHERE done;
```

`space gen` checks the SQL against your migrations. A typo in a table or column name is an error that names this file, before anything runs.

### Say what it means for the feature

`modules/todos/todos.ts` is where the feature's logic lives. Give the query a name in the feature's own words:

```ts [modules/todos/todos.ts]
import MainDb from "#space/db/main.ts";

/** Deletes every todo that is done. */
export const clearDone = MainDb.clearDone();
```

`clearDone` is an Effect: a description of work, not the work itself. It runs when something runs it, such as the Command in the next step.

### Declare a Command

The page runs server code through **Queries** (read) and **Commands** (write). Declare the new Command in `api.ts`, next to the others:

```ts [modules/todos/api.ts]
export const ClearDone = Command.make("ClearDone", {
	access: "anyone",
	invalidates: () => [ListTodos],
});
```

`access` says who may run it. `invalidates` says which Queries are out of date afterwards: the page loads `ListTodos` again on its own.

`api.ts` only _declares_ the Command, because the browser imports this file too. Never import server code into it.

### Implement it on the server

`api.server.ts` says what each Query and Command runs. Only the server loads it. Add `ClearDone` beside the others:

```ts [modules/todos/api.server.ts]
import { Api } from "spacefn";

import * as Todos from "./todos.ts";

export default Api.handle({
	Greeting: () => Todos.greeting,
	ListTodos: () => Todos.list,
	AddTodo: Todos.add,
	ToggleTodo: Todos.toggle,
	ClearDone: () => Todos.clearDone, // [!code ++]
});
```

If you forget this step, TypeScript tells you: `Api.handle` needs a handler for every Query and Command declared in `api.ts`.

### Add the button

Pages are [Effect UI](6-guides/4-frontend.md#effect-ui) components: a **model** (the page's state), **messages** (what can happen), an **update** for each message, and a **view**. Add a message, its update, and a button that sends it:

```ts [app/routes/index.ts]
import { AddTodo, ClearDone, Greeting, ListTodos, ToggleTodo } from "#modules/todos/api.ts"; // [!code ++]

const Message = UiSchema.TaggedEnum({
	UpdatedTitle: { value: Schema.String },
	SubmittedTodo: {},
	ClickedTodo: { id: Schema.Number },
	ClickedClearDone: {}, // [!code ++]
	RejectedTodo: {},
});

// ...inside .make({ update: { ... } }):
ClickedClearDone: ($) => $.run(ClearDone.make({}).pipe(orRejected)), // [!code ++]

// ...inside the view, after the list:
Ui.button(h, { variant: "outline" }) // [!code ++]
	.on("click", Message.ClickedClearDone()) // [!code ++]
	.children("Clear done"), // [!code ++]
```

`$.run(...)` runs the Command over RPC. `orRejected`, already in the file, turns a failure into the form's alert.

</div>

Save, and the dev server reloads. Tick a todo, click **Clear done**, and it disappears: the Command deleted it, and the list loaded again because `ClearDone` invalidates `ListTodos`.

> [!TIP] Let the types lead
> Every step above is checked by TypeScript. Misspell `clearDone`, forget the handler, or send the wrong payload, and the editor underlines it before you run anything.

## Test it

Tests live next to the code they test. Add one for the new function to `modules/todos/todos.test.ts`:

```ts [modules/todos/todos.test.ts]
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { testApp } from "spacefn/testing";

import entry from "../../app/entry.ts";
import * as Todos from "./todos.ts";

describe("todos", () => {
	it.effect("clears the todos that are done", () =>
		Effect.gen(function* () {
			// The app's entry.ts, in memory, on a fresh migrated database.
			const app = yield* testApp(entry);
			const left = yield* app.run(
				Effect.gen(function* () {
					yield* Todos.add({ title: "Write docs" });
					yield* Todos.add({ title: "Ship it" });
					yield* Todos.toggle({ id: 1 });
					yield* Todos.clearDone;
					return yield* Todos.list;
				}),
			);
			expect(left.map((todo) => todo.title)).toEqual(["Ship it"]);
		}),
	);
});
```

```sh
bun run test
```

`bun run test` runs every `*.test.ts` in `app/`, `modules/` and `lib/`. Nothing needs a running server or a real database. See [Testing](6-guides/9-testing.md).

## Deploy it

Push the app to GitHub, then create an application from it in [Laravel Cloud](https://cloud.laravel.com) and attach a Postgres database. Give it these commands:

| Setting        | Value                            |
| -------------- | -------------------------------- |
| Build command  | `bun install && bun space build` |
| Deploy command | `bun space migrate`              |
| Start command  | `bun space serve`                |
| Health check   | `/up`                            |

Each push to the branch deploys. Deployed, the app reads its variables from the environment, not `.env`, so set the ones in `.env.example` there. When it needs background Jobs on their own, attach Redis and add a worker that runs `bun space work`. See [Laravel Cloud](5-deployment/1-laravel-cloud.md).

## Where to next

<div class="cards">

- [Conventions](2-conventions.md)<br>How a folder becomes an app
- [Pages](6-guides/3-pages.md)<br>Params, access, forms and loading data
- [Database](6-guides/5-database.md)<br>Migrations, Models and typed SQL
- [Best practices](3-best-practices.md)<br>Keeping the app easy to change

</div>
