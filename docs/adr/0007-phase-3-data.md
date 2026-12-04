# Phase 3 settles the data layer this way

Phase 3 of the v0.12.0 spec moved `app/db/` to `database/`, made migrations TypeScript ([ADR 0004](0004-schema-builder-migrations.md)), and added Models, factories, seeds and the schema snapshot. The spec left some choices open, and some of what it asked for depends on later phases. This records how each went.

## Migrations

- Migrations only move forward. There is no `down` and no `space db rollback`: a schema change, including undoing one, is a new migration. The ledger is still `space_migrations`, with a checksum of the SQL each migration renders, so editing one that ran is refused.
- The CLI imports migrations and seeds with Node's native `import()` and its TypeScript type stripping, not a bundler. That keeps one copy of `effect` and `spacefn` between the CLI and the app's code, which a seed needs to use the app's Models on the CLI's connection. It needs a Node that strips types.
- The schema builder lives with the SQL analyzer (`src/sql/schema/`), since codegen replays it into the snapshot that types the `.sql` files.
- `Database.make` only takes SQLite drivers (`d1`, `durable-object`, `libsql`), so the builder and the snapshot render SQLite. `schema.on(dialect, ...)` is there for the dialects to come; Postgres and MySQL drivers are later work.

## Models

- `Model.Class` is Effect's `Model.Class` (its `select`/`insert`/`update` variants, `GeneratedByDb`, `DateTimeInsert`) with a small query builder of spacefn's on `effect/sql`'s `sql` templates, rather than `SqlModel.makeRepository`. The repository only finds by id, and the spec's `query().where(...).with(...)` needs more.
- Fields are camelCase and columns snake_case, mapped by name. A relation's default foreign key is `<model>Id` (`shopId`).
- Each column is a static, `Shop.slug`. A field named like a static every class has (`name`, `length`) or one of the Model's own (`table`, `query`) is only reachable as `Shop.columns.name`.
- `.with()` eager-loads with one query per relation. There is no lazy loading. A `hasOne` or `belongsTo` loads as an `Option`, since the row may be missing.
- `create` and `update` read the row back with `RETURNING *`. SQLite and Postgres have it; MySQL doesn't, and will need a second read when it arrives.
- A relation can't cross databases, so a Model and its relations share one `db`.

## Snapshot and drift

- `space gen` writes the snapshot's tables into each database class as a type, `"~spacefn/tables"`. `Model.Class` checks its fields against it, so drift is a `tsc` error at the Model (`ownerEmail has no column in shops`, `no migration creates table gone`), not a separate codegen step.
- It checks that each field's column and the table exist. It doesn't compare a field's Schema with the column's type, or flag a column the Model leaves out.

## CLI

- The commands are `space db status`, `space db migrate [--pretend]` and `space db seed`, each with `--db`. The spec's `space migrate` clashes with the existing `space migrate` codemod that `space upgrade` runs, so the rename waits for the CLI work of phase 7, with `migrate:fresh` and `--seed`.
- `--pretend` reads the ledger to know what's pending, and creates the empty ledger table if the database has none.
- The CLI reaches libSQL databases only. D1 and Durable Object databases migrate when the Worker starts and can't be seeded from the CLI yet.

## Ports

- The starters keep their todos in a `Todo` Model; toggling stays a `.sql` query, since it is one `UPDATE todos SET done = 1 - done`.
- mini-shopify keeps shops and products in Models and seeds a shop's database with `ProductFactory`. Selling stays a `.sql` query: the stock check and decrement must be one statement.

## Not done here

- `Model.ref` for Jobs (phase 4).
- A fresh, migrated database per test (phase 6).
- `make:*` generators, `migrate:fresh` and `migrate --seed` (phase 7).
- Postgres and MySQL drivers.
