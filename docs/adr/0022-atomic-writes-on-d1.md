# Atomic writes on D1: `atomic`, not a fake transaction, and no `transaction` in a D1 database's type

D1, the default database on Cloudflare, has no transactions, only atomic batches. Every database therefore gets `atomic([...statements])`: one transaction on SQLite and Postgres, `d1.batch()` on D1. `transaction` leaves the type of a D1 database class.

- **`atomic` takes statements, not an Effect.** A D1 batch can't read one statement's result before the next runs, so the API can't pretend it does. Statements are plain values: `Statement.insert(Order, input)`, `Statement.update(query, set)`, `Statement.delete(query)`, `Statement.upsert(...)`, and `.statement(params)` on each query file. They behave like the Model methods they mirror: the fields that set themselves are set, and deleting from a soft-deleting Model sets `deleted_at`. `atomic` gives a tuple typed per statement, rows or a count of rows changed.
- **Guards are `CHECK` constraints.** An `UPDATE … WHERE stock >= ?` that matches nothing isn't an error, so a D1 batch keeps the other writes. A constraint such as `CHECK (stock >= 0)` makes an over-sell a SQL error, which rolls the whole write back on every driver.
- **`space gen` writes a D1 database class without `transaction`.** The manifest resolves each database's driver per Platform, and a database on Cloudflare is D1 in `space dev` too, so the type matches what runs. Calling it is a type error with a hint, not a runtime defect (ADR 0001). The defect stays only for a database whose driver isn't resolved.
- **The name is `atomic`,** as the connection already calls it internally, so "batch" stays free for Job batches.

## Update: Model writes are statements

Per the API design audit, `Order.create(input)`, `query.update(set)`, `query.delete()` and `Model.upsert(...)` return a value that `yield*` runs alone and `atomic` collects without running, so one vocabulary covers both. `Statement.*` stays as an alias.

## Considered options

- Emulating transactions on D1 by buffering writes: rejected, since reads inside it would not see the buffered writes.
- An API to switch a database to the Durable Object driver: rejected, since such a database is opened per object, so it can't be a one-line switch. The docs compare the options instead.
- Rows only from `atomic`: rejected in favour of a typed tuple.
