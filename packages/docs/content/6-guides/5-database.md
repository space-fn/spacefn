---
icon: database
---

# Database

Each folder in `database/` is one database, SQLite or Postgres: `database/main/` is `main`. In it you write:

- the schema, as **migrations** in TypeScript,
- the queries a Model can't express, as `.sql` files,
- the rows to try the app with, as a **seed**.

A table's rows are **Models**, which live with the feature that owns them. `space gen` reads all of this and types `Main`, the database `config/db.ts` declares, so a typo in a column name is a type error, not a crash in production.

The todo app has users, their todos, and the files attached to a todo:

```txt
database/main/
├── migrations/
│   ├── 2026_01_01_000000_create_users.ts
│   ├── 2026_01_02_000000_create_todos.ts
│   └── 2026_02_01_000000_add_due_dates.ts
├── queries/
│   ├── count-open.sql
│   └── search-todos.sql
└── seed.ts
```

## `Database.make`

Each database is a Resource declared in `config/db.ts`. It says how the database is reached and when it migrates:

```ts [config/db.ts]
import { Database } from "spacefn";

export const Main = Database.make("main", { driver: "d1", migrateOn: "startup" });
```

- `dialect`: `sqlite`, the default, or `postgres`; see [Postgres](#postgres).
- `driver`: `d1`, `durable-object` or `libsql` for SQLite, `postgres` for Postgres; see [Drivers](#drivers). Left out, it's `d1` on Cloudflare, `libsql` elsewhere, and `postgres` for a Postgres database. A driver the Platform doesn't have stops `space gen`.
- `migrateOn`: `startup` applies pending migrations as the app starts. `call` never migrates by itself: your code calls `Main.migrate()`, or you run `space migrate`.
- `open` (optional): `startup`, the default, has `App.entry` open the database once, at startup. `manual` leaves it to your code, for a database per tenant; see [Databases the app opens](#databases-the-app-opens).

`Main` is the database itself: `space gen` puts the queries of `database/main/` on it, so code imports it from `#config/db.ts` and calls `Main.searchTodos(...)`. Where a type needs it as a requirement, write `typeof Main.Identifier`.

A folder in `database/` with no `Database.make` stops `space gen` with `DB_UNDECLARED`. That way every database's settings are written down in one place.

## Migrations

A migration is one change to the schema. Why not edit the tables by hand? Because the same files build your laptop's database, the test database and production's, in the same order, so they never drift apart.

Each file is named `<YYYY_MM_DD_HHMMSS>_<name>.ts`. They run in name order, each once. A migration's default export is `Migration.make`, which describes the change with a schema builder:

```ts [database/main/migrations/2026_01_02_000000_create_todos.ts]
import { Migration } from "spacefn";

export default Migration.make((schema) =>
	schema
		.create("todos", (t) => {
			t.id();
			t.foreignId("user_id").constrained().cascadeOnDelete();
			t.string("title");
			t.boolean("done").default(false);
			t.timestamps();
		})
		.create("attachments", (t) => {
			t.id();
			t.foreignId("todo_id").constrained().cascadeOnDelete();
			t.string("name");
			t.string("key"); // where the file is in its Bucket
		}),
);
```

A later change is a new file. This one adds an optional due date, with an index for the "due soon" page:

```ts [database/main/migrations/2026_02_01_000000_add_due_dates.ts]
import { Migration } from "spacefn";

export default Migration.make((schema) =>
	schema.table("todos", (t) => {
		t.date("due_on").nullable().index();
	}),
);
```

- **Tables:** `schema.create`, `schema.table` (change one), `schema.drop`, `schema.dropIfExists`, `schema.rename`, and `schema.raw(sql)` for what the builder has no word for. `schema.on("postgres", (s) => ...)` runs steps on one dialect only.
- **Columns:** `id`, `integer`, `bigInteger`, `float`, `decimal`, `string`, `text`, `boolean`, `date`, `dateTime`, `timestamp`, `timestamps`, `json`, `binary`, `uuid`, `translated` (see [i18n](13-i18n.md)) and `foreignId("user_id")`. Each takes `.nullable()`, `.default(value)`, `.unique()` and `.index()`.
- **Foreign keys:** `foreignId(...).constrained()` points at the table its name implies (`user_id` → `users.id`). Add `.cascadeOnDelete()`, `.nullOnDelete()`, or `.onDelete(action)` to say what happens when that row is deleted.
- **Changes:** `t.dropColumn`, `t.renameColumn`, `t.index`, `t.unique`, `t.dropIndex`, `t.dropUnique`.

Migrations only move forward: there is no `down`. A migration runs all at once or not at all. It's recorded with a checksum in a `space_migrations` table, so one edited after it ran is refused: change the schema with a new one instead. Files starting with `_` are drafts and are skipped.

Some statements can't run in a transaction, such as Postgres' `CREATE INDEX CONCURRENTLY`. `Migration.make((schema) => ..., { transaction: false })` runs that migration's steps one by one instead. A step that fails then leaves the ones before it applied, so keep such a migration to one step.

`space migrate --pretend` prints the SQL each pending migration would run, without running it.

With `migrateOn: "startup"`, a database migrates when the app starts, on every Platform. To migrate at a time you choose instead, set `migrateOn: "call"` and run them yourself: with `space migrate` for a libSQL database (below), or from your own code, such as an Endpoint behind admin middleware:

```ts [app/routes/admin/migrate.ts]
import { Endpoint } from "spacefn";

import { Main } from "#config/db.ts";

// POST /admin/migrate, guarded by app/routes/admin/_middleware.ts. Answers the ids it applied.
export default Endpoint.post({ access: "authenticated" }).handle(() => Main.migrate());
```

## Models

A Model is a table's rows as an Effect `Model.Class`. Use one for the everyday work: create a row, find it, change it, delete it. It lives in the feature that owns the rows, `modules/<feature>/models.ts`. Fields are camelCase; their columns are snake_case:

```ts [modules/todos/models.ts]
import { Schema } from "effect";
import { Model } from "spacefn";

import { Main } from "#config/db.ts";
import { User } from "#modules/users/models.ts";

export class Todo extends Model.Class<Todo>("Todo")(
	{
		id: Model.Id,
		userId: Schema.Number,
		title: Schema.String,
		done: Model.Bool,
		dueOn: Schema.NullOr(Schema.String),
		createdAt: Model.CreatedAt,
		updatedAt: Model.UpdatedAt,
	},
	{ table: "todos", db: Main },
) {
	static user = Model.belongsTo(() => User);
	static attachments = Model.hasMany(() => Attachment);
}

export class Attachment extends Model.Class<Attachment>("Attachment")(
	{ id: Model.Id, todoId: Schema.Number, name: Schema.String, key: Schema.String },
	{ table: "attachments", db: Main },
) {
	static todo = Model.belongsTo(() => Todo);
}
```

- `Model.Id` is generated by the database, `Model.CreatedAt` and `Model.UpdatedAt` are set for you, and `Model.Bool` stores `true`/`false` as SQLite's `1`/`0`. `primaryKey` names another field as the key.
- **Drift is a type error.** `space gen` writes the schema the migrations leave into `Main`'s type. A field with no column (`priority has no column in todos`) or a table no migration creates then fails `pnpm typecheck`. It checks that columns exist, not their types.

Read and write rows through the class. Each call needs its database, like a query does:

```ts [modules/todos/todos.ts]
import { Effect } from "effect";
import { Model } from "spacefn";

import { Todo } from "./models.ts";

export const basics = (userId: number) =>
	Effect.gen(function* () {
		const todo = yield* Todo.create({ userId, title: "Write docs", done: false, dueOn: null });
		const found = yield* Todo.findOrFail(todo.id);
		const open = yield* Todo.query()
			.where(Model.and(Todo.userId.eq(userId), Todo.done.eq(false)))
			.orderBy(Todo.id.desc())
			.limit(10)
			.get();
		const withFiles = yield* Todo.query().with(Todo.attachments, Todo.user).get();
		const done = yield* found.update({ done: true });
		yield* done.delete();
	});
```

- `find(key)` gives an `Option`; `findOrFail(key)` and `firstOrFail()` fail with `NotFound`, which a route answers with a 404. `count()` counts.
- `upsert(input, { on: [Product.sku] })` inserts a row, or updates the one with the same `sku`, in one statement, and gives it as stored. The `on` columns need a unique index. The update sets every column the insert has that an update may set, less the `on` ones; `update: [Product.price]` narrows it. `createdAt` stays, and `updatedAt` sets itself.
- Each column is a static with `eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `like`, `contains`, `startsWith`, `endsWith`, `in`, `isNull`, `asc` and `desc`; `Model.and` and `Model.or` combine conditions. Every column is also in `User.columns`, which is the only way to a field named like a class's own static: `User.name` is the class's name (`Function.name`), a string, so `User.name.asc()` doesn't type-check; write `User.columns.name.asc()`. The same goes for `length`.
- `like` takes its pattern as it is, so a `%` or `_` in it is a wildcard. For text a user typed, use `contains`, `startsWith` or `endsWith`: they escape it, so a search for `%` doesn't match every row. In a query file, pass `Model.escapeLike(q)` and end the pattern with `ESCAPE '\'`.
- **Relations** load onto each row with `.with(Todo.attachments, Todo.user)`; see [Relationships](#relationships).

A Model covers one table's rows, and the Pivots its relations go through. For any other join, or SQL a Model can't say, write a query file.

### Relationships

A relation is a static on the Model: `hasMany`, `hasOne`, `belongsTo`, and `belongsToMany` for a many-to-many link through a Pivot table. Its key is `<model>Id` (`todoId` for a `Todo`) unless `foreignKey` says otherwise. Keys are fields of the Model that holds them, so a misspelled one is a type error.

`.with(Todo.attachments, Todo.user)` loads relations onto each row, with one more query per relation. There is no lazy loading, so a page never runs a query per row by accident. A `hasOne` or `belongsTo` is an `Option`; a `hasMany` or `belongsToMany` is an array.

A Pivot holds only the two keys. Name its table; there is no naming convention to guess:

```ts [modules/catalog/models.ts]
export class Product extends Model.Class<Product>("Product")(
	{ id: Model.Id, name: Schema.String },
	{ table: "products", db: Main },
) {
	static tags = Model.belongsToMany(() => Tag, { pivot: "product_tags" }); // productId, tagId
}
```

```ts
yield* Product.tags.attach(product, [red.id, blue.id]); // a link that exists stays as it is
yield* Product.tags.detach(product, [red.id]); // or every link, with no keys
yield* Product.tags.sync(product, [blue.id, green.id]); // exactly these
const products = yield* Product.query().with(Product.tags).get(); // one join query
```

- `space make:migration create_product_tags --pivot product,tag` writes the Pivot with its two keys and a unique index on them. `attach` and `sync` rely on that index.
- `sync` inserts the new links, then deletes the others. D1 has no transactions, so a failure halfway leaves extra links, never missing ones.
- A Pivot table or key no migration creates is a type error, as for a Model.
- A link that carries data of its own, such as a team member's role, is a Model: reach it with `hasMany` and `belongsTo`.

### Scopes

A Scope is a reusable part of a query: a plain function, kept as a static on the Model and applied with `.pipe`. A Scope that takes arguments is a function that returns one:

```ts [modules/todos/models.ts]
export class Todo extends Model.Class<Todo>("Todo")({ ... }, { table: "todos", db: Main }) {
	static open: Model.Scope<typeof Todo> = (q) => q.where(Todo.done.eq(false));
	static ownedBy =
		(userId: number): Model.Scope<typeof Todo> =>
		(q) =>
			q.where(Todo.userId.eq(userId));
}
```

```ts
const mine = yield* Todo.query().pipe(Todo.open, Todo.ownedBy(userId)).orderBy(Todo.id.desc()).get();
```

There is no registry of named Scopes, and no Scope an app applies to every query: a tenant filter is a `.pipe(forTeam(id))` a reader can see.

### Pagination

`paginate({ page, perPage })` gives a Paginated result: a page of rows, by offset, and what a pager needs.

```ts
const page = yield* Todo.query().pipe(Todo.open).orderBy(Todo.id.desc()).paginate({ page: 2, perPage: 20 });
// { rows, total, page: 2, perPage: 20, pages }
```

- It runs two queries: the page, and a count of every row the query matches. `pages` is 0 when there are none.
- It sets the limit and offset itself. Keep an `orderBy`, or rows may move between pages.
- The result fits the Kit's `Table.page` and `Pagination`. A `page` or `perPage` below 1 is a defect: validate it in the route.
- A Query that returns one declares it with `Paginated.schema(Row)`, from `spacefn` or `spacefn/ui`: `success: Paginated.schema(TodoRow)`.

### Aggregates and bulk writes

Everything that names a column takes the column itself, never its name as a string:

```ts
const open = Todo.query().pipe(Todo.open);
const total = yield* open.sum(Todo.estimate); // 0 when no row matches
const average = yield* open.avg(Todo.estimate); // an Option, like min and max
const latest = yield* open.max(Todo.createdAt);
const any = yield* open.exists();
const titles = yield* open.orderBy(Todo.id.asc()).pluck(Todo.columns.title);

const closed = yield* open.where(Todo.dueOn.lt(today)).update({ done: true }); // how many rows
const removed = yield* Todo.query().where(Todo.done.eq(true)).delete(); // how many rows
```

- Like `count`, `sum`, `avg`, `min`, `max` and `exists` run over every row the query matches, without its order, limit or offset. `pluck` keeps them.
- `update` and `delete` are one statement each. `update` also sets the fields that set themselves, such as `updatedAt`. An order, limit or offset on them is a defect.

`chunk(size)` walks a large table in batches, for a Job or a console command. It is a `Stream` of row arrays, ordered by primary key: each batch is one query that starts after the last key of the one before, so rows written meanwhile don't shift it. Relations from `.with` load with each batch. A custom `orderBy` with `chunk` is a defect.

```ts
yield* Todo.query().pipe(Todo.open).chunk(500).pipe(
	Stream.runForEach((todos) => remind(todos)),
);
```

### Soft deletes

A soft-deleting Model keeps deleted rows, marked Trashed by the time in their `deletedAt`. Give it a `deletedAt: Model.DeletedAt` field and `softDeletes: true`; its migration needs `t.dateTime("deleted_at").nullable()`. Both are checked for Drift, and `space make:model Todo --migration --soft-deletes` writes them.

```ts
export class Todo extends Model.Class<Todo>("Todo")(
	{ id: Model.Id, title: Schema.String, deletedAt: Model.DeletedAt },
	{ table: "todos", db: AppDb, softDeletes: true },
) {}

yield* todo.delete(); // sets deletedAt
yield* Todo.query().get(); // leaves Trashed rows out
yield* Todo.query().withTrashed().get(); // every row
yield* Todo.query().onlyTrashed().get(); // only Trashed rows
const back = yield* todo.restore(); // clears deletedAt, gives the Todo
yield* todo.forceDelete(); // removes the row for good
```

- Leaving Trashed rows out is the only Default scope, and an app can't add its own: filter by tenant with a Scope you can see, `.pipe(forTeam(id))`. A query file's raw SQL skips it, so filter `deleted_at` there yourself.
- `find`, `count`, the aggregates, `chunk`, `paginate` and a bulk `update` leave Trashed rows out too, unless the query says `withTrashed()` or `onlyTrashed()`.
- A bulk `delete()` trashes the rows it matches. `onlyTrashed().restore()` and `onlyTrashed().forceDelete()` bring back or remove Trashed rows in bulk, and give how many.
- Relations loaded with `.with` leave the related Model's Trashed rows out, through a Pivot too. Deleting a parent never cascades to its children.
- `upsert` on a Trashed row updates it and leaves it Trashed.
- `withTrashed`, `onlyTrashed`, `restore` and `forceDelete` exist only on a soft-deleting Model: on any other they are a type error.

### Attachments

An **Attachment** is a file on a Model: a JSON column, `{ key, filename, size, contentType }`, whose object lives in a bucket. Declare the field with the bucket, the types it takes and its largest size; its migration column is `t.attachment("avatar")`, a nullable JSON column, and Drift checks both:

```ts [modules/users/models.ts]
import { Model } from "spacefn";

import { Uploads } from "#config/storage.ts";

export class User extends Model.Class<User>("User")(
	{
		id: Model.Id,
		name: Schema.String,
		avatar: Model.Attachment.field(Uploads, { types: ["image/png", "image/jpeg"], maxBytes: 2_000_000 }),
	},
	{ table: "users", db: Main },
) {}
```

```ts
const user = yield* User.create({ name, avatar: yield* Model.Attachment.store(file) });
const src = yield* user.avatar!.url(); // a Signed URL, for an hour unless you pass expiresIn
yield* user.update({ avatar: null }); // clears it, and deletes the object
```

- `Model.Attachment.store(file)` takes a `File`, such as one from a multipart form. The write checks the size, then the type the bytes prove, not the one the browser sent: a `.png` that isn't a PNG fails with `UnsupportedMediaType`, a file over `maxBytes` with `PayloadTooLarge`. `types` may say `image/*`.
- The framework picks the key, `<table>/<field>/<random id>/<filename>`, so two files never collide and none can be guessed.
- Replacing an Attachment, or deleting its row, deletes the old object once the transaction commits; a rollback keeps it. A soft delete keeps the object, and `forceDelete` deletes it. A delete that fails logs a warning instead of failing the request, since the row is already right.
- An object written for a row that then fails to save is deleted. One written in an outer transaction that later rolls back is left behind, as is the object of a row `upsert` replaces: orphaned objects are allowed, and nothing sweeps them yet.
- Set an Attachment on one row at a time, with `create`, `update` or `upsert`; a bulk `update` that sets one is refused.
- Several files on one row are a `hasMany` Model with an Attachment each.

**Direct uploads.** On a bucket made with `directUploads`, the field signs an upload under one of its keys, and gives a `token` to hand back once the browser has sent the file:

```ts
const upload = yield* User.avatar.presignUpload({ filename, contentType, size }); // { url, headers, key, token }
// …the browser PUTs the file to upload.url…
yield* user.update({ avatar: yield* Model.Attachment.fromUpload(token) });
```

The token is signed for that field and lasts a day, so a request can't claim another row's file. `fromUpload` reads the first bytes back and checks them like `store` does; an object that fails is deleted.

**Public Attachments.** `visibility: "public"` gives stable URLs with no signature, cached for a year: use it for files anyone may see, such as product photos.

**Variants.** A Variant is a smaller copy of an image Attachment, such as a thumbnail. Declare each on the field, with a width, a height or both, in pixels:

```ts
avatar: Model.Attachment.field(Uploads, {
	types: ["image/png", "image/jpeg"],
	maxBytes: 2_000_000,
	variants: { thumb: { width: 64, height: 64 }, card: { width: 400, fit: "contain" } },
}),
```

```ts
const src = yield* user.avatar!.url("thumb"); // only a declared name type-checks
```

- `fit` is how the image fills the box: `cover` (the default) crops it to fill, `contain` fits it inside, `scale-down` fits it inside but never enlarges it. A Variant keeps the original's format.
- The App makes a Variant on its first request and keeps it at `variants/<name>/<key>` in the same bucket, so later requests are served like any object. It's deleted with the original. A Variant of a file that isn't a PNG, JPEG, WebP, AVIF or GIF is a 404.
- On Cloudflare the deploy binds the Images service, `IMAGES`, to an App that uses a bucket. If `space dev`'s local binding can't resize, the App serves the original instead and logs one warning.
- On Bun the App resizes with `sharp`: add it to the App's dependencies with `pnpm add sharp`. Without it, a Variant request fails and says so.

### Factories

`Model.factory` makes rows for tests and seeds:

```ts [modules/todos/models.ts]
export const TodoFactory = Model.factory(Todo, {
	definition: (n) => ({ userId: 1, title: `Todo ${n}`, done: false, dueOn: null }),
	states: { done: { done: true } },
});
```

```ts
yield* TodoFactory.createMany(3);
yield* TodoFactory.state("done").create({ title: "Ship it" });
const unsaved = TodoFactory.make(); // the fields, not saved
```

## Queries

SQL that a Model can't say, such as a join, a count or a search: one query per file in `queries/`. You write plain SQL, and `space gen` gives it a typed function. The file's name is the function's: `find-todo.sql` (or `find_todo.sql`, or `findTodo.sql`) is `findTodo`. What it returns comes from the statement:

| Statement                                                    | Returns              |
| ------------------------------------------------------------ | -------------------- |
| `SELECT`, `VALUES`, a `WITH` that only reads, or `RETURNING` | `ReadonlyArray<Row>` |
| anything else: `INSERT`, `UPDATE`, `DELETE`, ...             | nothing              |
| any statement, with a `-- :one` line                         | `Option<Row>`        |

`-- :many` and `-- :exec` set the other two the same way, when the statement says otherwise.

```sql [database/main/queries/count-open.sql]
-- :one
-- @param userId number
-- @column n number
SELECT count(*) AS n FROM todos WHERE user_id = :userId AND done = 0;
```

- **Parameters** are `:name`. Declare their type with `-- @param name type`, or they're `unknown`.
- **Columns** are typed from the schema. An expression (`count(*) AS n`) needs `-- @column n number`, and a `0`/`1` column becomes a boolean with `-- @column done boolean`.
- **Types:** `string`, `number`, `boolean`, `bytes` (`Uint8Array`) and `unknown`; add `?` for nullable (`string?`).
- **Optional filters:** lines between `-- case` and `-- end` are included only when their `-- when` parameters are given, so one query serves a search form:

```sql [database/main/queries/search-todos.sql]
-- @param done boolean
-- @param q string
SELECT id, title, done FROM todos WHERE 1 = 1
-- case
-- when done
AND done = :done
-- when q
AND title LIKE '%' || :q || '%'
-- end
ORDER BY id;
```

A folder in `queries/` groups its queries under its name, as deep as you like:

```txt
database/main/queries/
├── search-todos.sql          Main.searchTodos()
└── todos/
    ├── mark-done.sql         Main.todos.markDone({ id })
    └── stats/
        └── count-done.sql    Main.todos.stats.countDone()
```

A query and a folder can't share a name (`todos.sql` beside `todos/`). Files and folders starting with `_` are drafts and skipped. A query file is in its database's dialect: the one place an app is tied to it. `space gen` checks every query file with SQLite's parser, so on Postgres keep them to SQL both understand, and write Postgres-only SQL with `` sql`...` `` templates.

`space gen` checks each query against the schema the migrations leave and reports a wrong column or table with its file. The VS Code extension shows the same as you type.

## Using a database

Import the generated class and call its queries on it:

```ts
import { Main } from "#config/db.ts";

const todos = yield* Main.searchTodos({ q: "ship" });
const open = yield* Main.countOpen({ userId: 1 }); // Option<{ n: number }>
```

`yield* Main` gives every query at once, as a service to pass around. Queries and Models fail with Effect's `SqlError`, which says why (a constraint, for example), so you can handle it. A row that doesn't match the generated types or the Model is a defect. For SQL that doesn't fit a query file, get Effect's `SqlClient` with `` sql`...` `` templates; the VS Code extension checks those too.

## Writes that must be atomic

`Shop.atomic([...])` runs a list of statements so that all of them apply or none do. It is one transaction on SQLite and Postgres, and one batch on D1, which has no transactions:

```ts
import { Shop } from "#config/db.ts";
import { Order } from "#modules/orders/models.ts";

const [order, taken] = yield* Shop.atomic([
	Order.create({ productId, quantity }),
	Shop.takeStock.statement({ productId, quantity }),
]);
```

A Model write is a statement as well as an Effect: `yield*` runs it alone, and `atomic` collects it without running it, so the same words cover both:

- **`Model.create(input)`** writes one row, and gives it as stored. Inside `atomic`, an Attachment field takes a value already stored, not a file.
- **`Model.upsert(input, { on })`** inserts or updates one row, and gives it as stored.
- **`query.update(changes)`** and **`query.delete()`**, `Product.query().where(Product.stock.eq(0)).update({ listed: false })`, give the count of rows they changed. On a soft-deleting Model, `delete()` sets `deletedAt`.
- **`.statement(params)`** on any query file, `Shop.orders.cancel.statement({ id })` for one in a folder, takes the same params as the query.

The result is a tuple typed per statement: the row from `create` or `upsert`, the count from `update` or `delete`, the rows (or an `Option` for a `-- :one` query) from a query that returns rows, and the count of rows changed from one that returns nothing. All the statements must belong to the database you call `atomic` on. `Statement.insert`, `Statement.upsert`, `Statement.update` and `Statement.delete` from `spacefn` are the same statements under their older names.

**A statement can't read the result of the one before it**, since a D1 batch sends them all at once. Make the database refuse a bad write with a `CHECK` constraint instead of a `WHERE` that matches nothing. The schema builder has no word for one yet, so create that table with `schema.raw`:

```ts
schema.raw(
	"CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT NOT NULL, stock INTEGER NOT NULL CHECK (stock >= 0))",
);
```

```sql [database/shop/queries/take-stock.sql]
-- @param productId number
-- @param quantity number
UPDATE products SET stock = stock - :quantity WHERE id = :productId;
```

An `UPDATE … WHERE stock >= :quantity` that matches no row is not an error, so the order would be kept with no stock taken. With the `CHECK`, an over-sell fails with a `SqlError` whose reason is a `ConstraintError`, and the whole `atomic` rolls back on every driver.

Dispatch Jobs after `atomic` succeeds, so a worker finds the rows.

On D1, `space gen` leaves `transaction` off the database: calling it is a type error, and `atomic` is how to write there. On SQLite and Postgres `Shop.transaction(effect)` stays, for work that reads between its writes. When a D1 database needs that too, the `durable-object` driver has transactions: its data lives inside each Durable Object, so it suits data split per room, tenant or user, not one shared table.

## Seeds

`database/<name>/seed.ts` fills a database with rows to try the app with. Its default export is an Effect that uses the database, usually through factories:

```ts [database/main/seed.ts]
import { Effect } from "effect";

import { TodoFactory } from "#modules/todos/models.ts";
import { UserFactory } from "#modules/users/models.ts";

export default Effect.gen(function* () {
	const ada = yield* UserFactory.create({ name: "Ada", email: "ada@example.com" });
	yield* TodoFactory.createMany(3, { userId: ada.id });
	yield* TodoFactory.state("done").create({ userId: ada.id, title: "Set up the app" });
});
```

`space db:seed` runs it, after `space migrate`; `space migrate --seed` does both.

## Drivers

Each database names its driver in `Database.make`, so one app can mix them: `main` on D1 and `rooms` inside Durable Objects, say, or `main` on Postgres and the per-tenant ones on libSQL.

| Driver           | Dialect  | Platform   | Where the data is                                                                                                                                      |
| ---------------- | -------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `d1`             | SQLite   | Cloudflare | A D1 database, created on deploy.                                                                                                                      |
| `durable-object` | SQLite   | Cloudflare | Inside each Durable Object: `Main.layer(durableObjectSql(ctx.storage))` in its constructor.                                                            |
| `libsql`         | SQLite   | all        | `DB_<NAME>_URL` (and `DB_<NAME>_AUTH_TOKEN`): Turso, `sqld`, or a `file:`.                                                                             |
| `postgres`       | Postgres | all        | `DATABASE_URL` (`DATABASE_URL_<NAME>` for another) on Bun, `DB_<NAME>_URL` through Hyperdrive on Cloudflare: Neon, Supabase, RDS, any Postgres server. |

On Bun, a libSQL database without a URL is a local file, `.space/data/<name>.db` (or `$SPACE_DATA_DIR/<name>.db`), in WAL mode so the web, jobs and schedule processes share it. A Worker has no file to fall back on: on Cloudflare a libSQL database needs its URL even in dev, and `space check` warns when it isn't set (use `d1` for a local one). D1 has no transactions: write there with [`atomic`](#writes-that-must-be-atomic), which runs as one batch.

## Postgres

A database with `dialect: "postgres"` is Postgres everywhere: in development, in tests and in production. Its migrations, Models and factories are the same code as on SQLite; the schema builder writes Postgres types (`boolean`, `timestamptz`, `jsonb`, `bytea`), and `Model.Bool` reads either kind of boolean.

```ts [config/db.ts]
export const Main = Database.make("main", { dialect: "postgres", migrateOn: "startup" });
```

- **`DATABASE_URL`**, `postgres://user:password@host:5432/db`, is the main database's URL (`DATABASE_URL_<NAME>` for another), read from `.env` locally and from the environment on deploy. Without it, the app uses PGlite in `.space/`. Neon, Supabase, RDS and any other server work the same. A Worker can't keep a pool, so on Cloudflare the deploy puts a Hyperdrive connection in front of `DB_<NAME>_URL` instead: it pools and caches the Worker's connections, and the password stays out of the Worker's env.
- **Values** come back in SQLite's shapes, so the same code reads either: timestamps as ISO strings (`infinity` and `-infinity` as those words), `json` and `jsonb` as JSON text, `bigint` and `numeric` as numbers. A `bigint` past 2^53 or a `numeric` of more than 15 digits stays exact as a string, which a `number` field refuses: type that column `string`. SQLite has no exact integer past 2^53 (libSQL fails on one, D1 rounds it), so store such a value as text there.
- **Tests** run on pglite, Postgres compiled to WebAssembly, in memory: `testApp` gives each test a fresh database with the migrations applied, so no server is needed. Add `@effect/sql-pglite` as a dev dependency.
- **`space migrate`** and its commands work on Postgres too; `migrate:fresh` drops the tables of the connection's schema.

### Hosted Postgres

Laravel Cloud's Postgres, Neon, Supabase and RDS all work the same: set the database's URL and deploy. On Cloudflare, Alchemy can create a Neon project and put Hyperdrive in front of it; see [Infrastructure](../8-cloudflare/3-infrastructure.md#raw-alchemy-resources).

## Databases the app opens

Some apps have many databases of one shape, such as one per customer team. Why? Each team's data is then apart from the others', and can be moved or deleted on its own. Write the shape once as a folder in `database/`, with `open: "manual"`:

```ts [config/db.ts]
export const Team = Database.make("team", {
	driver: "libsql",
	migrateOn: "startup",
	open: "manual",
});
```

`space gen` types `TeamDb`'s queries as usual. But `App.entry` doesn't open it, a deploy creates nothing for it, and `space migrate` skips it unless `--db team` names it. Open each database yourself with `TeamDb.layer(connection)`, which applies the migrations when it builds, and provide it where it's used:

```ts
import { libsql } from "spacefn/libsql";

const acme = TeamDb.layer(libsql({ url: "libsql://team-acme.turso.io", authToken }));
yield* Todo.query().get().pipe(Effect.provide(acme));
```

`libsql` from `spacefn/libsql` talks to libSQL over HTTP (Turso, `sqld`, `turso dev`) with the fetch-only client, so it runs on every Platform, in Workers and Durable Objects too. A local `file:` database needs the native client, `libsqlDatabase` from `spacefn/bun/runtime`. A Postgres database per tenant opens the same way, with `postgres({ url })` from `spacefn/postgres`.

To keep one connection per tenant across requests, an Effect `LayerMap` from the tenant's key to its layer opens each on first use and closes it when idle. A query or command that names the tenant in its args runs on that tenant's layer, with `Effect.provide(effect, Tenants.get(key))`; a `_middleware.ts` does the same for a route. `examples/mini-shopify` does this, creating each shop's database with Turso's Platform API.

## `space migrate`

For libSQL and Postgres databases:

```bash
space migrate:status             # applied, pending, and edited migrations
space migrate                    # apply what's pending
space migrate --pretend          # print the SQL it would run
space migrate:fresh --seed       # drop every table, migrate, then seed
space db:seed --db main          # run database/main/seed.ts
```

It reads `.env`, like the app. D1 and Durable Object databases migrate when the Worker starts.
