---
icon: terminal-2
---

# CLI

`space` comes with `spacefn`. Run it with `bun space <command>`, or through the app's scripts (`bun run dev`). `space list` prints every command, then the app's own in [`console/`](../4-folders/10-console.md).

Every command reads `config/` (or `infra/app.ts` in a [Cloudflare](../8-cloudflare/index.md) app), so it already knows your databases, queues and variables. There is nothing else to set up.

## Run

| Command                                             | What it does                                                                                                                                                                                                                                  |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `space new [dir] [--platform bun\|cloudflare]`      | Creates an app with `create-spacefn`, through the package manager that ran `space`.                                                                                                                                                           |
| `space dev [--port N] [--app name]`                 | Runs the app locally and regenerates `.space/` on every change. Bun: Vite inside Bun, with Jobs and the schedule in the same process. Cloudflare: workerd through Alchemy. `/__space` links the tools it adds: the Kit showcase and the docs. |
| `space build [--app name]`                          | `vite build` with `configs/vite.ts`, into `dist/`. Cloudflare builds during `deploy`.                                                                                                                                                         |
| `space serve [--app name]`                          | Runs the build on Bun: HTTP on `PORT` (on `::`, with `GET /up` for health checks), the Jobs and the schedule. Stops on SIGTERM. Loads `.env` when there is one.                                                                               |
| `space deploy [--stage S] [--yes]`                  | Cloudflare: `alchemy deploy infra/app.ts` for stage `S` (default `prod`). `--yes` skips the approval.                                                                                                                                         |
| `space destroy [--stage S] [--yes]`                 | Cloudflare: `alchemy destroy infra/app.ts`: deletes everything stage `S` deployed, its data included; `prod` keeps its databases, buckets and volumes (see `retain`).                                                                         |
| `space check [--stage S]`                           | Checks Bun, `config/`, `.space/` and the Platform's tools, and says what to fix. With `--stage`, checks the variables in `.env.S` and the environment.                                                                                        |
| `space <command> [--stage S]`                       | A command of `console/`, and `jobs:failed`, `jobs:retry`, `feature:activate`, `feature:deactivate`, `down` and `up`: with `--stage`, runs with the variables in `.env.S` and not `.env`.                                                      |
| `space route:list [--app name]`                     | Lists each App's Pages and Endpoints: method, path, kind and file.                                                                                                                                                                            |
| `space repl [--stage S] [--write] [--app name]`     | A prompt on the App's services: run Effects and `yield*` Models. Dev opens the local databases, `--stage` a stage's Postgres or libSQL, read-only unless `--write`. See [REPL](#repl).                                                        |
| `space gen [--watch] [--prod]`                      | Writes `.space/` from `app/`, `database/` and `configs/`. `--prod` takes `.prod.ts` files instead of `.dev.ts`.                                                                                                                               |
| `space docs [--port N]`                             | Serves your `docs/` and spacefn's docs at `http://localhost:4321/`. `space dev` serves them too, at `/__space/docs/`. See [Writing docs](3-writing-docs.md).                                                                                  |
| `space clean`                                       | Deletes generated files and builds. Keeps local data.                                                                                                                                                                                         |
| `space feature:activate <name> [--for key]`         | Turns a [Feature](../6-guides/6-services.md#features) on for everyone, or `--for` one scope's key, on the App's Kv. `space feature:deactivate` turns it off.                                                                                  |
| `space down [--app name] [--secret s] [--retry 60]` | Takes the Apps down for [maintenance](#maintenance) until `space up`.                                                                                                                                                                         |
| `space jobs:failed [--queue name]`                  | Lists the [failed Jobs](../6-guides/7-jobs.md#failed-jobs) kept in Postgres at `DATABASE_URL` (Bun and `space dev`). `space jobs:retry --id <id>`, `--queue <name>` or `--all` sends them back to run again.                                  |
| `space key:generate [--rotate] [--show]`            | Writes a new `APP_KEY` for [Crypt](../6-guides/6-services.md#encryption) to `.env`. `--rotate` keeps the old one in `APP_PREVIOUS_KEYS`; `--show` prints a key instead.                                                                       |
| `space locale:add <locale> [--app name]`            | Copies the default Locale's Lang files into `app/lang/<locale>/` to translate. See [I18n](../6-guides/13-i18n.md).                                                                                                                            |
| `space locale:set <locale> <key> <text>`            | Sets an [Override](../6-guides/13-i18n.md#overrides) on the App's Kv; `--unset` drops it.                                                                                                                                                     |
| `space upgrade`                                     | Updates spacefn and what moves with it, then regenerates. See [Upgrading](#upgrading).                                                                                                                                                        |
| `space upgrade:code`                                | Rewrites the app's imports for what a release moved, such as pages to `spacefn/datastar`. `space upgrade` runs it.                                                                                                                            |

Tests run with the app's `test` script: Vitest, with `configs/vitest.ts`.

## Maintenance

`space down` takes every App of the Stack down, or one with `--app`, and `space up` brings them back. While an App is down, each request gets a `503` with `Retry-After` (60 seconds, or `--retry`): a browser gets the App's [`_503` page](../6-guides/2-routes.md#error-pages) or the Kit's, an API call or `fetch` JSON. Jobs, the schedule and `/up` keep running.

```sh
bun space down --stage prod --secret let-me-in --retry 300
bun space up --stage prod
```

With `--secret`, open any page with `?secret=let-me-in` to look around while it's down: it sets a cookie, signed with `APP_KEY`, for that browser until the next `space down`. An App without `APP_KEY` lets only that one request through.

It's `space:down` on the App's Kv, written like `feature:activate`: the local Kv without `--stage`, that stage's with it. Each request reads it. On Cloudflare, Workers KV takes up to 60 seconds to reach every location, so the App goes down, and back up, within a minute.

## REPL

`space repl` opens a prompt on the App's services, to try a query or look at data. The exports of each module's `models.ts`, `jobs.ts`, `events.ts`, `mail.ts` and `policies.ts` are in scope, with `Effect`. A line with `yield*` runs in `Effect.gen`, and `const` keeps its result for the next lines. A line that gives an Effect runs it. `.exit` leaves.

```txt
$ bun space repl
space repl: shop (dev)
Databases:
  main: /home/me/shop/.space/data/main.db
In scope: Effect, Post, PostPolicy, PublishPost
space> const post = yield* Post.find(1)
space> post.title
'Hello'
```

In dev it opens the databases `space dev` uses: Postgres at `DATABASE_URL` (PGlite in `.space/` without it), libSQL at `DB_<NAME>_URL`, and for D1 and Durable Object SQLite the local file `space dev` keeps (run `space dev` once first; with several Durable Objects, the newest). Kv and Queues are on Redis at `REDIS_URL`, or in memory. It never migrates.

`--stage S` reads `.env.S` and opens the Postgres or libSQL databases it names; D1 and Durable Object SQLite aren't reachable from the CLI. The session is read-only: a write fails with `REPL_READ_ONLY` on libSQL, and Postgres refuses it. `--write` lets it change data. On `prod` or `production` it asks before it starts.

## Database

These reach Postgres at `DATABASE_URL` (`DATABASE_URL_<NAME>` for another, PGlite in `.space/` without one), and libSQL at `DB_<NAME>_URL`, from `.env` and the environment. D1 and Durable Object databases migrate when the app starts. `--db name` picks one database; without it, each one. See [Database](../6-guides/5-database.md).

| Command                                | What it does                                                                                                                                                                                  |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `space migrate:status`                 | Compares the migration files with each database's ledger: applied, pending and edited. Exits non-zero when one is pending or edited.                                                          |
| `space migrate [--seed]`               | Applies pending migrations. `--seed` then runs each `database/<name>/seed.ts`.                                                                                                                |
| `space migrate --pretend`              | Prints the SQL of pending migrations without running it.                                                                                                                                      |
| `space migrate:fresh [--seed] [--yes]` | Drops every table, the ledger included, then migrates. It asks first, naming each database and its host; `--yes` skips that.                                                                  |
| `space db:seed [--yes]`                | Runs `database/<name>/seed.ts` on each database. Like the three above, `--stage S` reads `.env.S` instead of `.env`, for that stage's databases; then it asks first, as `migrate:fresh` does. |

## Generate

Each writes files to start from and prints them. None overwrites a file: a name that is taken is an error. `--module` and `--db` default to the only module or database.

| Command                                                               | What it writes                                                                                                                                                                                                                            |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `space make:module <name>`                                            | `modules/<name>/`: `api.ts`, `api.server.ts` and its logic.                                                                                                                                                                               |
| `space make:model <Name> [--migration] [--factory] [--soft-deletes]`  | A Model in `modules/<module>/models.ts`, by default the module of its plural. `--migration` adds its `create_<table>` migration, `--factory` its factory, `--soft-deletes` a `deletedAt` field and column.                                |
| `space make:policy <Model> [--module m]`                              | A Model's Policy in `modules/<module>/policies.ts`, its `view`, `create`, `update` and `delete` rules stubbed to `false`. See [Authorization](../6-guides/8-auth.md#authorization).                                                       |
| `space make:query <Name> [--module m]`                                | A [Query](../4-folders/2-modules.md#queries-and-commands) in `modules/<module>/api.ts`, and its handler in the `Api.handle` of `api.server.ts`.                                                                                           |
| `space make:command <Name> [--module m]`                              | A [Command](../4-folders/2-modules.md#queries-and-commands) in `modules/<module>/api.ts`, and its handler in `api.server.ts`. A command for `space` itself is `make:console`.                                                             |
| `space make:endpoint <path> [--method m] [--app name]`                | An [Endpoint](../6-guides/2-routes.md) in `app/routes/`: `webhooks/[id]` is `/webhooks/:id`. `--method` is `get` (the default), `post`, `put`, `patch` or `delete`.                                                                       |
| `space make:channel <Name> [--module m]`                              | A [Channel](../6-guides/15-realtime.md) in `modules/<module>/api.ts`, at `<name>/:id`.                                                                                                                                                    |
| `space make:migration <name> [--db name] [--pivot a,b]`               | A migration in `database/<db>/migrations/`. `create_<table>` creates the table; another name, like `add_due_on_to_todos`, changes one. `--pivot product,tag` makes the table a Pivot of the two keys.                                     |
| `space make:job <Name> [--queue Q] [--module m]`                      | A Job in `modules/<module>/jobs.ts`.                                                                                                                                                                                                      |
| `space make:event <Name>`                                             | An Event in `modules/<module>/events.ts`.                                                                                                                                                                                                 |
| `space make:mailable <Name> [--queued] [--queue Q]`                   | A Mailable in `modules/<module>/mail.ts`. `--queued` names a Queue in its class, so `Mail.queue` sends it later. `make:mail` is its deprecated old name.                                                                                  |
| `space make:notification <Name> [--recipient M] [--queued] [--table]` | A Notification in `modules/<module>/notifications.ts`, for the Model `M` (`User` by default). `--queued` names a Queue in its class, so `Notification.queue` sends it later. `--table` writes the migration of the `notifications` table. |
| `space make:page <path> [--app name]`                                 | A Page in `app/routes/`: `todos/[id]` is `/todos/:id`.                                                                                                                                                                                    |
| `space make:scaffold <Name> <field:type...> [--api]`                  | The [Scaffold](#scaffold) for a new Model: its module, migration, Policy, Pages (or Endpoints with `--api`) and test. `--force` overwrites.                                                                                               |
| `space make:console <name>`                                           | A command in `console/`: `todos:prune` is `console/todos/prune.ts`.                                                                                                                                                                       |
| `space make:auth [--db name] [--app name]`                            | A `users` module: sign-up, sign-in, password reset and email verification. In a Stack of several Apps, `--app` picks the App that gets the Pages. See [Auth](../6-guides/8-auth.md).                                                      |
| `space make:theme --from <url> [--app name]`                          | Rewrites the App's `theme.css` from a [tweakcn](https://tweakcn.com) theme or a shadcn registry item. Unlike the others, it replaces the file. See [Kit](../6-guides/11-kit.md).                                                          |

### Scaffold

`space make:scaffold` writes the Scaffold for one new Model from a list of typed fields: a starting point the App then owns.

```sh
bun space make:scaffold Post title:string body:text? published_at:datetime? author:belongsTo:User
```

A field is `name:type`, with `?` when it is nullable, or `name:belongsTo:Model`. The types are `string`, `text`, `int`, `number`, `boolean`, `date`, `datetime` and `json`. `id`, `createdAt` and `updatedAt` are its own. For `Post` it writes:

| File                                         | What it is                                                                                                           |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `modules/posts/models.ts`                    | `Post`, with a `belongsTo` per relation                                                                              |
| `database/<db>/migrations/…_create_posts.ts` | Its table. A relation to a Model of another database gets the key column, without a foreign key                      |
| `modules/posts/policies.ts`                  | `PostPolicy`, every rule `true` and marked `TODO: who may?`                                                          |
| `modules/posts/api.ts`, `api.server.ts`      | `ListPosts`, paged with `paginate`, `ShowPost`, `CreatePost`, `UpdatePost` and `DeletePost`, all for signed-in users |
| `modules/posts/posts.ts`                     | The logic they run                                                                                                   |
| `modules/posts/posts.test.ts`                | Creates, lists, changes and deletes a post, and checks that a guest can't                                            |
| `app/routes/posts/index.ts`, `[id].ts`       | The Pages: a Kit table of posts with a form to add one, and a form to change one                                     |

`--api` writes Endpoints in place of the Pages: `app/routes/api/posts.ts` (`GET` lists a page, `POST` creates) and `app/routes/api/posts/[id].ts` (`GET`, then `PATCH` and `DELETE`, which ask `PostPolicy`). `--db` picks the database, and `--app` the App when there are several.

Unlike the others, it writes several files, so before writing any it lists every one that is there already, and stops. `--force` overwrites them. Then fill in the `TODO`s: who the Policy lets in, and the env and user the test needs. A nullable field is optional in the forms, and a `json` field is left out of them.

## Upgrading

`space upgrade` reads the latest release from the registry, prints each change as `old → new`, and installs them at once with the app's package manager:

| Package                     | Moves to                                       |
| --------------------------- | ---------------------------------------------- |
| `spacefn`, `spacefn-docs`   | the latest release                             |
| `alchemy` and its providers | the exact version that release is built on     |
| `effect`, `vite`            | what that release needs, if the app's is older |
| everything else             | stays: the app's choice                        |

Then it runs the new release's `space upgrade:code`, which rewrites imports for what moved, and `space gen`.

An exact version stays exact. If the install fails or you stop it, `package.json` and the lockfile are put back and installed again. A version it can't edit, such as `catalog:` or `workspace:`, stops it before anything changes. It needs `npm` to read the registry, whichever package manager the app uses.

> [!IMPORTANT]
> In spacefn 0.11.0, `space upgrade` updates only spacefn. From that version, upgrade with the latest one's instead: `bun spacefn@latest upgrade`.
>
> From 0.22, the html helpers are in `spacefn/html`, the HTTP errors in `spacefn/errors`, and the kit in `spacefn/kit`. If you upgrade by hand, run `bun space upgrade:code`: it moves each import to where the name is now.

## Errors

Every command prints errors with a code, the file and a hint, for example:

```txt
[DB_UNDECLARED] database/main: database/main/ is not a declared database
  hint: Declare it: export const Main = Database.make("main") in config/db.ts (on Cloudflare, in infra/db.ts, and list it in the App's uses).
```

[Errors](4-errors.md) lists every code.
