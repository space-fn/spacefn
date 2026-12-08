# The REPL runs in the CLI, never inside a deployed App

`space repl` runs the App's entry in the CLI's own process through `runInApp`, as `space jobs:failed` does, so it sees the App's real layer. It reaches data only where the CLI can connect to it directly. No App, not even in dev, gets a route that runs code it is sent.

- **In dev,** the REPL opens the local SQLite file that `space dev` keeps for D1 or DO SQLite through the Node SQLite driver. The other bindings use the same local stubs `space dev` uses.
- **`--stage` works only with Postgres and libSQL,** which the CLI can connect to with the stage's env. Any other database is an error that names it. Remote D1 is deferred, because the D1 HTTP API would need a driver of its own.
- **A remote session is read-only unless `--write` is passed.** Stages named `prod` or `production` also ask for confirmation once at start.

## Considered options

- An eval route in the running dev Worker, so the REPL could use the real D1 binding: rejected. Code that runs whatever it is sent shouldn't exist in an App's bundle, even behind a dev check.
- Remote D1 through the D1 HTTP API, read-only: deferred. It's where production ops on Cloudflare would gain most, but it needs a new ORM driver.
