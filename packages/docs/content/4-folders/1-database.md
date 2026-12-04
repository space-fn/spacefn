---
title: database/
icon: database
---

# database/

One folder per database. Its name is the database's: `database/main/` is `main`, imported as `MainDb` from `#space/db/main.ts`. You write its schema as TypeScript migrations and the queries a Model can't say in SQL, and `space gen` turns them into a typed service.

```txt
database/
├── main/
│   ├── migrations/
│   │   ├── 2026_01_01_000000_create_todos.ts     Migration.make(...)
│   │   └── 2026_02_01_000000_add_due_dates.ts
│   ├── queries/
│   │   ├── toggle-todo.sql        MainDb.toggleTodo({ id })
│   │   └── todos/
│   │       └── mark-done.sql      MainDb.todos.markDone({ id })
│   └── seed.ts                    space db seed
└── analytics/                     a second database, AnalyticsDb
    └── ...
```

The **Models** over its tables live with the features that own them, in `modules/<feature>/models.ts`.

## `Database.make`

Each folder is a database [`infra/db.ts`](0-infra.md#dbts) declares, with how it's reached and when it migrates. A folder with no declaration stops `space gen` with `DB_UNDECLARED`:

```ts [infra/db.ts]
import { Database } from "spacefn";

export const Main = Database.make("main", { driver: "d1", migrateOn: "startup" });
```

| Key         | Values                                                                                    |
| ----------- | ----------------------------------------------------------------------------------------- |
| `driver`    | `d1` or `durable-object` (Cloudflare), `libsql` (both Platforms)                          |
| `migrateOn` | `startup`: pending migrations run as the app starts. `call`: you run them                 |
| `open`      | `startup` (the default): the entry opens it. `manual`: your code does, for one per tenant |

## `migrations/`

`<YYYY_MM_DD_HHMMSS>_<name>.ts`, applied in name order, each once and only forward:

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

A migration edited after it ran is refused, so change the schema with a new one. `space db migrate --pretend` prints the SQL.

## `queries/`

One statement per file. The file name is the function's, `find-todo.sql` is `findTodo`, and a folder groups its queries under its name. Comments type what SQL can't say:

```sql [database/main/queries/find-todo.sql]
-- :one
-- @param id number
SELECT id, title, done FROM todos WHERE id = :id;
```

`space gen` checks every query against the migrations, and reports a wrong table or column with its file.

## `seed.ts`

Rows to try the app with: its default export is an Effect, usually calling factories. `space db seed` runs it.

## Using it

```ts [modules/todos/todos.ts]
import MainDb from "#space/db/main.ts";

import { Todo } from "./models.ts";

export const list = Todo.query().orderBy(Todo.id.asc()).get();
export const add = (title: string) => Todo.create({ title, done: false });
export const toggle = (id: number) => MainDb.toggleTodo({ id });
```

Files and folders starting with `_` are drafts, skipped in all three places.

Read more in [Database](../6-guides/5-database.md).
