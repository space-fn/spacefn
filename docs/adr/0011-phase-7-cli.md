# Phase 7 settles the CLI this way

Phase 7 of the v0.12.0 spec gave `space` its final verbs: `migrate` and its variants, `make:*`, `route:list`, `list`, `check`, `new`, and commands of the app's own in `console/`. Phase 3's interim `space db status|migrate|seed` is gone, with no shim. The spec left some choices open. This records how each went.

## Verbs

| Verb                   | What it does                                                                                                                            |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `space migrate`        | Applies pending migrations. `--pretend` prints their SQL; `--seed` runs `seed.ts` afterwards.                                           |
| `space migrate:status` | Compares the migration files with each database's ledger (was `space db status`).                                                       |
| `space migrate:fresh`  | Drops every table, the ledger included, then migrates. `--seed` seeds. Asks first, unless `--yes`; without a terminal it needs `--yes`. |
| `space db:seed`        | Runs `database/<name>/seed.ts` (was `space db seed`). Laravel's name, so it reads as expected.                                          |
| `space check`          | Was `space doctor`. It also gives the schedule's daylight-saving warning ([ADR 0008](0008-phase-4-background.md)).                      |
| `space upgrade:code`   | The import codemod that used to be `space migrate`; `space upgrade` runs it after installing.                                           |

- Every database verb takes `--db <name>`, as `space db` did ([ADR 0007](0007-phase-3-data.md)): the CLI still reaches libSQL databases only, and an `open: "manual"` database is only migrated when `--db` names it.
- `migrate:fresh` drops what `sqlite_master` lists, so it is SQLite's for now. Phase 8's Postgres dialect adds its own.
- `space doctor` is not kept as an alias. The VS Code extension runs `space check` and `space migrate:status`.
- A 0.11 `space upgrade` runs the new binary's `migrate`, which now migrates databases. Upgrading from 0.11 then fails on a missing `DB_<NAME>_URL` or migrates the local database. The upgrade guide says to run `space upgrade:code` by hand.
- `space new [dir]` runs `create-spacefn` through the package manager that runs `space`, read from `npm_config_user_agent` (`pnpm create spacefn`, `bun create spacefn`, and so on; npm when it is none of pnpm, bun or yarn). `--platform` passes through; without it, create-spacefn asks. The template stays in `create-spacefn`, so there is one copy.
- `space route:list` prints each App's Pages and Endpoints from the codegen plan: method, path, kind and file. It reads `app/` without importing it: an Endpoint's method is read from its `Endpoint.get(` (or `.post(`, ...) call, and a file without one is listed as `ANY`.
- `space list` groups the built-in verbs, then the app's own from `console/`.

## Generators

- Each generator is one file in `packages/spacefn/src/infra/make/`, listed in `make/index.ts`. A generator is `{ name, description, config, run }`, with `config` an Effect CLI config of its arguments and flags: the CLI builds `make:<name>` from it. Phase 5's `make:auth` became one: `make/auth.ts`, listed like the others. `run` returns the files it wrote, and may add `next`, the steps it can't do itself, which the CLI prints after them.
- A generator never overwrites: a file that is there is an error, except `make:auth`, which keeps it and prints `kept`. A file that a generator adds to, like a module's `models.ts`, `jobs.ts`, `events.ts` or `mail.ts`, is appended to, with the imports it lacks added at the top. A class name already in the file is an error.
- A module's folder is `--module`, or the only module, or else an error that lists them. `make:model Shop` defaults to the `shops` module, made if missing.
- A Model's database is `--db`, or the only folder in `database/`. Its table is the plural, snake-cased name: `OrderItem` is `order_items`.
- `make:model --migration` writes `create_<table>`; `--factory` adds a `Model.factory` next to the Model.
- `make:migration create_orders` writes `database/<db>/migrations/<YYYY_MM_DD_HHMMSS>_create_orders.ts`, in UTC. A name starting with `create_` creates the table, any other alters it. The stamp is at least a second after the newest migration's, so `make:model --migration` followed by `make:migration` in the same second still runs in that order.
- `make:job` needs a queue. It takes `--queue`, or the only Queue exported from `infra/queue.ts`.
- `make:page dashboard/[id]` writes `app/routes/dashboard/[id].ts`, or `app/<app>/routes/...` with `--app` when the Stack has several Apps.
- `make:console monitors:summary` writes `console/monitors/summary.ts`.
- There is no `make:command`. A Command is an RPC mutation in this glossary, and a module's `api.ts` declares those. A CLI command is a `Console.command`, made by `make:console`.

## Console commands

- `Console.command({ args, app, description, run })` comes from `spacefn`. `args` is a `Schema.Struct`. Each field is a flag, kebab-cased: `dryRun` is `--dry-run`. There are no positional arguments.
- A field's flag type comes from its encoded type: `Boolean` is a switch, `Number` takes a number, anything else takes a string. An optional field is an optional flag. A required `Boolean` is `false` when the flag is left out, since a switch can't be required. The struct then decodes what the flags parsed, so `Schema.NumberFromString` and `Schema.Number` both work.
- `app` is optional when the Stack has one App. With `app`, `run` gets that App's services, and `tsc` fails when `run` needs a Resource that the App's `uses` leaves out, as `App.make` does for routes.
- `space` finds console commands by scanning `console/` and imports only the command it runs, so a broken command breaks only itself.
- A command runs on Node, in the CLI. It loads the command, then the App's `entry.ts` through one Vite module runner, with `spacefn/platform` resolved to the Node Platform's Capabilities. That holds for a Cloudflare App too: Kv, Queue and the rest are the local ones in `.space/data`, and only libSQL databases connect. A command that must reach a deployed Cloudflare App's KV or D1 should call one of its Endpoints instead.
- `.env` is loaded first, as for the database verbs.
- A built-in verb wins over a console command of the same name. `space list` flags the file that never runs. The spec said `space check`; `space list` is where the console commands are listed already, and `check` stays about what dev and deploy need.
- `make:console` makes `console/` exist, and the apps' `configs/tsconfig.json` includes it, so `tsc` checks the commands.

## Phases 5 and 6

Both landed before this phase.

- Phase 5's `make:auth` is a generator in `make/auth.ts`, and its next step is `space migrate`.
- There is no `space test`: phase 6 settled on `pnpm test` running Vitest ([ADR 0010](0010-phase-6-testing.md)). A console command's `run` is an ordinary Effect, so a test can provide it a `testApp` and call it.
