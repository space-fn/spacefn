---
description: Every error code spacefn prints, and what to do about it
icon: alert-triangle
---

# Errors

spacefn's own errors have a code, a message, usually the file, and a hint that says how to fix it:

```txt
[DB_UNDECLARED] database/main: database/main/ is not a database infra/ declares
  hint: Declare it: export const Main = Database.make("main") in infra/db.ts, and list it in the App's uses.
```

The message and the hint name the file, the variable or the value at fault, so read them first. This page lists every code, to search for one or to see what else a check covers. An error without a code is not spacefn's own: it comes from your code or from a library.

A request's errors (`NotFound`, `Conflict` and the rest) are not codes: they are answered with their HTTP status. See [Errors](../6-guides/2-routes.md#errors) in the routes guide.

## Stack and infra/

Found when `space gen`, `space dev`, `space build` or `space deploy` reads `infra/`.

| Code                   | What it means                                                                                        |
| ---------------------- | ---------------------------------------------------------------------------------------------------- |
| `INFRA_MISSING`        | There is no `infra/app.ts`, and no `config/` for a Bun App.                                          |
| `INFRA_LOAD`           | A file in `infra/` threw while it was loaded.                                                        |
| `INFRA_STACK`          | The default export of `infra/app.ts` is not a `Stack`.                                               |
| `INFRA_UNEXPORTED`     | An App uses a Resource that no file in `infra/` exports.                                             |
| `INFRA_RESOURCE_FILE`  | An App uses a Resource declared in `infra/app.ts` and not in a file of its own.                      |
| `INFRA_GENERATED`      | `.space/infra.json` is missing or unreadable: run `space gen`.                                       |
| `CONFIG_OBSERVE`       | A file in `config/` declares Observe, which a Bun App doesn't serve from `config/` yet.              |
| `APP_DUPLICATE`        | Two Apps of the Stack have the same name.                                                            |
| `APP_PICK`             | The Stack has several Apps and the command needs one (`--app <name>`), or no App has the name given. |
| `APP_MODULE_MISSING`   | `App.make`'s `modules` lists a name with no `modules/<name>/` folder.                                |
| `NAME_INVALID`         | A Stack, Database, Queue or other Resource has a name that isn't lowercase letters, digits and `-`.  |
| `PLATFORM_UNSUPPORTED` | The App uses something its Platform doesn't run, such as a D1 database on Bun.                       |
| `GITIGNORE_SPACE`      | `.space/` is not in `.gitignore`.                                                                    |
| `ENTRY_MISSING`        | The App has no `entry.ts`.                                                                           |
| `ENTRY_LOAD`           | The App's `entry.ts` threw while a deploy read its Jobs and schedule.                                |
| `ENTRY_DEFAULT`        | The default export of `entry.ts` is not an `app(...)`.                                               |
| `OBSERVE_FILE`         | `Observe.make` is not exported from a file of its own in `infra/`.                                   |
| `OBSERVE_ENTRY`        | Observe has `access`, so it needs its own entry file, which is missing.                              |
| `OBSERVE_UNLISTED`     | An App reports to an Observe that the Stack's `apps` don't list.                                     |
| `OBSERVE_ACCESS`       | Observe has neither `access` nor `token`, so nothing guards the dashboard.                           |
| `OBSERVE_OPTIONS`      | One of Observe's options is not a duration, or `sample` is not between 0 and 1.                      |

## Routes, pages and assets

Found by `space gen`, or when the App starts.

| Code                   | What it means                                                                                                                |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `ROUTE_BAD_SEGMENT`    | A file or folder name in `app/routes/` is not a valid path segment.                                                          |
| `ROUTE_DUP`            | Two route files serve the same path.                                                                                         |
| `ROUTE_EXPORT`         | A route file's default export is not an Endpoint or an array of them.                                                        |
| `MIDDLEWARE_EXPORT`    | A `_middleware.ts` file's default export is not a middleware or an array of them.                                            |
| `UI_TAG_DUP`           | Two pages get the same route name.                                                                                           |
| `UI_EXPORT`            | `.space/ui/server.ts` is out of date: run `space gen`.                                                                       |
| `UI_API`               | An `api.ts` and its `api.server.ts` don't match: a Query or Command is missing or extra.                                     |
| `API_SHARED_MISSING`   | An `api.server.ts` has no `api.ts` beside it.                                                                                |
| `PUBLIC_AT_ROOT`       | `public/` is at the app root; each App serves its own `app/public/` (`app/<name>/public/`).                                  |
| `PUBLIC_SHADOWS_ROUTE` | A file in `app/public/` is served at a route's path, so the route never answers.                                             |
| `ASSETS_DUP_ENTRY`     | Two files in `assets/` share a name, so their bundles would collide.                                                         |
| `MARKDOWN_NEEDS_DOCS`  | A `.md` file is imported, and rendering it needs `spacefn-docs`, which isn't installed.                                      |
| `REDIRECT_EXTERNAL`    | `redirect()` got a target that is not a path of this App, without `external: true`.                                          |
| `DOCS_UNMOUNTED`       | An App lists a Docs site that no route file serves: add `app/routes/docs/[[...path]].ts` with `export default <Docs>.route`. |
| `DOCS_MOUNTED_TWICE`   | Two route files serve the same Docs site.                                                                                    |
| `DOCS_ROUTE`           | The route file that serves a Docs site isn't a catch-all: name it `[[...path]].ts`.                                          |
| `DOCS_DIR`             | A Docs site's `dir` doesn't exist.                                                                                           |
| `DOCS_RENDER`          | A Docs site's Markdown didn't render; the message has the cause.                                                             |
| `DOCS_PACKAGE`         | A Docs site needs `spacefn-docs` as a dev dependency, to render it while building.                                           |
| `DOCS_MISSING`         | The App started without a Docs site's rendered pages: run `space gen`.                                                       |

## Databases, migrations and queries

Found by `space gen` and the `migrate` commands, or when a database opens.

| Code                     | What it means                                                                                               |
| ------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `DB_UNDECLARED`          | A folder in `database/` is not a database that `infra/` declares.                                           |
| `DB_DRIVER`              | A database's driver doesn't fit its dialect, or doesn't run on this Platform.                               |
| `DB_CONNECT`             | A libSQL database can't be opened: check the URL, the token, or that the folder is writable.                |
| `DB_START`               | A database didn't start; the message has the cause.                                                         |
| `DB_EXPORT`              | The generated database module is out of date: run `space gen`.                                              |
| `DB_TRANSACTION`         | A transaction was asked of a D1 database, which has none.                                                   |
| `DB_PARAM_TYPE`          | A query's `@param` has an unknown type.                                                                     |
| `DB_QUERY_RESERVED`      | A query file or folder has a name the database class already uses.                                          |
| `MIGRATION_NAME`         | A migration file is not named `YYYY_MM_DD_HHMMSS_name.ts`.                                                  |
| `MIGRATION_LOAD`         | A migration file threw while it was loaded.                                                                 |
| `MIGRATION_EXPORT`       | A migration file has no `Migration.make(...)` default export.                                               |
| `MIGRATION_SCHEMA`       | A migration changes a table or column that the migrations before it didn't make.                            |
| `MIGRATION_UNSUPPORTED`  | A migration does something its dialect can't.                                                               |
| `QUERY_NAME`             | A query file's or folder's name doesn't give a function name.                                               |
| `QUERY_NAME_HEADER`      | A query file still has a `-- name:` line; the name comes from the file name.                                |
| `QUERY_MODE`             | A query file sets its mode (`-- :one`, `-- :many`, `-- :exec`) more than once.                              |
| `QUERY_MULTIPLE`         | A query file has more than one statement.                                                                   |
| `QUERY_DUP`              | Two files give the same query name.                                                                         |
| `QUERY_INVALID`          | The SQL doesn't run against the tables the migrations make.                                                 |
| `QUERY_UNDECLARED_PARAM` | A `-- when` line names a parameter with no `@param`.                                                        |
| `PARAM_POSITIONAL`       | A query uses `?` instead of a named parameter (`:name`).                                                    |
| `INFER_EXPR`             | A returned column is an expression, so its type needs a `-- @column` line.                                  |
| `INFER_BAD_TYPE`         | A `@column` line has an unknown type.                                                                       |
| `INFER_DUP_COLUMN`       | A query returns the same column name twice.                                                                 |
| `SQL_TRANSACTION`        | A migration has `BEGIN`, `COMMIT`, `ROLLBACK` or `END`; each of its statements runs in its own transaction. |

## Lang files

| Code             | What it means                                                                             |
| ---------------- | ----------------------------------------------------------------------------------------- |
| `LANG_PATH`      | A file in `lang/` is not at `lang/<locale>/<namespace>.json`.                             |
| `LANG_JSON`      | A Lang file is not valid JSON.                                                            |
| `LANG_VALUE`     | A Lang file is not an object, or one of its values is not a Translation.                  |
| `LANG_SYNTAX`    | A Translation's placeholders or plural rules don't parse.                                 |
| `LANG_DEFAULT`   | The default Locale has no Lang files.                                                     |
| `LANG_NAMESPACE` | A page loads a Namespace the default Locale lacks.                                        |
| `LANG_ADD`       | `space locale:add` found no Lang files to copy from.                                      |
| `LANG_OVERRIDE`  | An override names a Locale or key the App doesn't have, or its text is not a Translation. |

## Configuration and services

Raised when the App starts or while it runs.

| Code                 | What it means                                                                   |
| -------------------- | ------------------------------------------------------------------------------- |
| `ENV_INVALID`        | Environment variables are missing or don't fit their types: it names every one. |
| `CRYPT_KEY`          | `Crypt` has no key, or the key is not valid: run `space key:generate`.          |
| `AUTH_TOKENS`        | API tokens were used without `tokens: true` on `Auth.session`.                  |
| `JOB_UNKNOWN`        | A queue delivered a Job whose class is not in the entry's `jobs`.               |
| `QUEUE_NO_CONSUMER`  | A batch arrived for a queue that no Job of this App runs on.                    |
| `OBSERVE_BASIN`      | Observe can't write to or read from its Basin store.                            |
| `OBSERVE_CLICKHOUSE` | Observe can't reach ClickHouse.                                                 |

## Commands

| Code                   | What it means                                                                                                                   |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `SCAN_IO`              | `space gen` could not read a file or folder of the App.                                                                         |
| `GEN_WRITE`            | `space gen` could not write into `.space/`.                                                                                     |
| `MAKE`                 | A `make:` command can't write what was asked: the name can't be used or is taken, or the module or database isn't there.        |
| `CONSOLE_LOAD`         | A file in `console/` threw while it was loaded.                                                                                 |
| `CONSOLE_DEFAULT`      | A file in `console/` doesn't default-export a `Console.command`.                                                                |
| `CONSOLE_ARGS`         | A console command got arguments that don't fit its flags.                                                                       |
| `JOBS_FAILED`          | `space jobs:failed` or `jobs:retry` has no state database to read, wasn't told which Jobs, or found no failed Job with that id. |
| `REPL_LOCAL_DB`        | `space repl` found no local file for a D1 or Durable Object database: run `space dev` once.                                     |
| `REPL_STAGE`           | `space repl --stage` reaches Postgres and libSQL only, and a database of the App uses another driver.                           |
| `REPL_STAGE_URL`       | `space repl --stage` found no `<BINDING>_URL` for a database in the stage's env file.                                           |
| `REPL_READ_ONLY`       | A `space repl --stage` session ran a write: start it with `--write` to change data.                                             |
| `DEV_PORT_INVALID`     | `--port` is not a number from 0 to 65535.                                                                                       |
| `DEV_PORT_UNAVAILABLE` | `space dev` can't listen on the port: something else has it.                                                                    |
| `BUILD_TEST_MODE`      | A build was started with `--mode test`, which would ship the memory Platform.                                                   |
| `DEPLOY_ENV_INVALID`   | A deploy was stopped because the App can't start with the stage's variables.                                                    |
| `DEPLOY_ENV_RESERVED`  | On Cloudflare, a variable has the name of one of the Worker's bindings (`KV`, `BLOB`, a database's or a queue's).               |
| `DEPLOY_BIND_RESERVED` | On Cloudflare, an App's `bind` names a binding spacefn makes (`KV`, `BLOB`, a database's or a queue's).                         |
| `DEPLOY_BIND_VALUE`    | On Bun, an App's `bind` gives something other than a string: bind its URL.                                                      |
| `DEPLOY_DOMAIN_SHARED` | On Cloudflare, two Apps would deploy to the `domain` of one Platform: give each App its own.                                    |
| `DEPLOY_WAF_DOMAIN`    | On Cloudflare, `waf` is set on a Platform with no `domain` to protect.                                                          |
| `DEPLOY_WAF_SHARED`    | On Cloudflare, two Apps of the Stack would set the WAF rules of one zone: set `waf` on one of them.                             |
| `DEPLOY_ZONE_MISSING`  | On Cloudflare, no zone in the account holds the `domain` that `waf` protects.                                                   |
| `DEPLOY_INBOX_APEX`    | On Cloudflare, an Inbox's domain is the zone itself: receive on a subdomain, or pass `apex: true`.                              |
| `DEPLOY_UNHEALTHY`     | On Bun, the new container didn't pass its health check: `docker logs <container>` says why.                                     |
| `UPGRADE_NO_APP`       | `space upgrade` can't read `package.json`: run it from the app's root.                                                          |
| `UPGRADE_NO_SPACEFN`   | `spacefn` isn't in `package.json`.                                                                                              |
| `UPGRADE_LOOKUP`       | `space upgrade` can't read spacefn's latest release from the registry.                                                          |
| `UPGRADE_UNEDITABLE`   | A dependency to upgrade is not a version or range (a `workspace:` or `catalog:` one, say).                                      |
| `UPGRADE_FAILED`       | A step of the upgrade exited with an error; `package.json` and the lockfile are put back.                                       |
| `UPGRADE_INCOMPLETE`   | After the install, a package is not at the version the upgrade asked for.                                                       |

## Tests

| Code        | What it means                                                                                    |
| ----------- | ------------------------------------------------------------------------------------------------ |
| `TEST_APP`  | `testApp` can't load the App: it isn't in the Stack, or Vitest runs without the spacefn plugin.  |
| `HTTP_FAKE` | The App made an HTTP request that no fake of `Http.fake` answers. Tests never reach the network. |
