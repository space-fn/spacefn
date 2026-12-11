---
title: database/
icon: database
---

# database/

`database/` has one folder per database. In it you write the database's tables, as migrations, and the SQL a Model can't say, as query files. `space gen` reads both, checks each query against the tables, and writes a typed service for it.

The folder's name is the database's: `database/main/` is `main`, and `Database.make("main", ...)` in `config/db.ts` declares it, as `Main`. Import `Main` from `#config/db.ts`: `space gen` puts the queries on it.

```txt
database/
├── main/
│   ├── migrations/
│   │   ├── 2026_01_01_000000_create_todos.ts     Migration.make(...)
│   │   └── 2026_02_01_000000_add_due_dates.ts
│   ├── queries/
│   │   ├── find-todo.sql          Main.findTodo({ id })
│   │   └── todos/
│   │       └── mark-done.sql      Main.todos.markDone({ id })
│   └── seed.ts                    run by space db:seed
└── analytics/                     a second database, AnalyticsDb
    └── ...
```

The **Models** over its tables live with the features that own them, in `modules/<feature>/models.ts`. Files and folders starting with `_` are skipped in `migrations/` and `queries/`, so you can keep a draft there.

## Declared in `config/db.ts`

Each folder is a database that [`config/db.ts`](0-config.md#dbts) declares, with how it's reached and when it migrates. A folder without one stops `space gen` with `DB_UNDECLARED`:

```ts [config/db.ts]
import { Database } from "spacefn";

export const Main = Database.make("main", { dialect: "postgres" });
```

| Option      | Values                                                                                                |
| ----------- | ----------------------------------------------------------------------------------------------------- |
| `dialect`   | `postgres`, or `sqlite` (the default)                                                                 |
| `driver`    | SQLite: `libsql`, or `d1` and `durable-object` on Cloudflare. Postgres: `postgres`                    |
| `migrateOn` | `startup` (the default): pending migrations run as the app starts. `call`: only when you run them     |
| `open`      | `startup` (the default): the entry opens it. `manual`: your code does, as for one database per tenant |

Postgres is at `DATABASE_URL` (`DATABASE_URL_<NAME>` for another), and PGlite without it. On Cloudflare, the App that reads it lists it in its `uses`, in `infra/app.ts`. See [Database](../6-guides/5-database.md#drivers) for each driver.

## `migrations/`

A migration changes the tables. Its name starts with the date and time, `<YYYY_MM_DD_HHMMSS>_<name>.ts`, so name order is the order you wrote them in:

```ts [database/main/migrations/2026_01_01_000000_create_todos.ts]
import { Migration } from "spacefn";

export default Migration.make((schema) =>
	schema.create("todos", (t) => {
		t.id();
		t.string("title");
		t.boolean("done").default(false);
	}),
);
```

Each migration runs once, in name order, and only forward. spacefn keeps a checksum of each one it ran. Edit a migration that already ran on a database, and migrating that database stops with an error that says so. To change a table, add a new migration.

`space migrate --pretend` prints the SQL of the pending migrations without running it, and `space migrate:status` lists which have run.

## `queries/`

One SQL statement per file. The file's name is the function's: `find-todo.sql` is `Main.findTodo`. A folder groups its queries under its name: `todos/mark-done.sql` is `Main.todos.markDone`.

Comments say what SQL can't: `@param` types each `:name`, and `-- :one` returns a single row, as an `Option`:

```sql [database/main/queries/find-todo.sql]
-- :one
-- @param id number
SELECT id, title, done FROM todos WHERE id = :id;
```

```sql [database/main/queries/todos/mark-done.sql]
-- @param id number
UPDATE todos SET done = 1 WHERE id = :id;
```

Without `-- :one`, a `SELECT` returns its rows, and an `UPDATE`, `INSERT` or `DELETE` returns nothing (unless it has `RETURNING`). `space gen` checks every query against the tables the migrations make, and reports a wrong table or column with its file.

## `seed.ts`

Rows to try the app with. Its default export is an Effect, which usually calls a Model's factory. `space db:seed` runs it on each migrated database:

```ts [modules/todos/factories.ts]
import { Model } from "spacefn";

import { Todo } from "./models.ts";

/** Todos for tests and the seed: "Todo 1", "Todo 2", and so on, not done. */
export const TodoFactory = Model.factory(Todo, {
	definition: (n) => ({ title: `Todo ${n}`, done: false }),
	states: { done: { done: true } },
});
```

```ts [database/main/seed.ts]
import { Effect } from "effect";

import { TodoFactory } from "#modules/todos/factories.ts";

export default Effect.gen(function* () {
	yield* TodoFactory.createMany(5);
	yield* TodoFactory.state("done").create({ title: "Install spacefn" });
});
```

The seed runs in one transaction (except on D1, which has none), so one that fails half way leaves no rows behind. Besides the database it may read the env variables of the App that uses it, from `.env` and the environment: `yield* FreeProjects`. Nothing else is there: no queue, no mail, no signed-in user, so write the Models, or their factories, rather than call code that needs those.

## Using it

A feature reads and writes one table's rows through its Model, and calls the query files for the rest:

```ts [modules/todos/todos.ts]
import { Effect, Option } from "effect";

import { Main } from "#config/db.ts";

import { Todo } from "./models.ts";

export const list = Todo.query().orderBy(Todo.id.asc()).get();
export const add = ({ title }: { readonly title: string }) => Todo.create({ title, done: false });

/** The todo's title, if there is a todo with this id. */
export const title = (id: number) =>
	Effect.map(Main.findTodo({ id }), Option.map((todo) => todo.title));
export const markDone = (id: number) => Main.todos.markDone({ id });
```

Read more in [Database](../6-guides/5-database.md).
