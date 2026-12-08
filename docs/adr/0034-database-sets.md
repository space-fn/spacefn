# Database sets: many databases created on the fly

Apps such as one-database-per-workspace products need databases created at runtime, as Turso Cloud offers. A **Database set** is a Resource declared once with a schema and its migrations, `DatabaseSet.make("workspaces", { key: Schema.String })`, whose databases are opened by key, `Workspaces.open(id)`, following ADR 0029. It is built after ADR 0033's Platform change.

- **`open` creates the database** the first time a key is opened. A wrong key then makes an empty database, so the key should come from a row the App has already checked, such as a team id.
- **Migrations run lazily**, when each database opens, as the `durable-object` driver already does. Migrating thousands of databases at deploy time doesn't scale.
- **Cloudflare backs it with a Durable Object per key**, each with its own SQLite database, which any handler can open. This generalizes the `durable-object` driver, which works only inside the App's own Durable Object class.
- **Bun backs it with a libSQL file per key** under `/data`, and with sqld namespaces when the App runs as more than one container.
- **The verbs are `open` and `delete`,** plus `list` on Bun only. There are no queries across databases.
- **No tenant concept:** ADR 0023 still holds. A Database set is a storage shape, and which key a request uses is the App's own code.

## Considered options

- Turso Cloud as a backend reached by URL: left for later.
- An explicit `create` before `open`: rejected, as it adds a step for every new workspace to guard against a mistake the App's own lookup already prevents.
