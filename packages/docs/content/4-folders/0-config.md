---
title: config/
icon: adjustments
---

# config/

`config/` says what the app is made of: its **Resources**, such as env variables, databases, queues and buckets. Each file only declares things. Nothing in it handles a request.

Why a folder of its own? Because both sides read it. Your code reads a Resource with `yield*`, and `space` reads the same Resource to check `.env`, run migrations and write `.env.example`. So the database your code uses and the one that gets migrated can't drift apart.

```txt
config/
├── env.ts       the env variables the app reads
├── db.ts        the databases
├── queue.ts     the queues Jobs run on
├── storage.ts   the buckets
└── observe.ts   the Observe dashboard
```

The app uses every Resource that a file in `config/` exports, so there is nothing to list. The names above are a habit, not a rule: a Resource can be declared in any file of `config/`. Import one from your code with `#config/...`:

```ts [modules/todos/todos.ts]
import { Greeting } from "#config/env.ts";
```

`space gen` writes `.env.example` from what `config/` declares, so a new variable shows up there as soon as you add it.

## `env.ts`

One Resource per variable, with its type:

```ts [config/env.ts]
import { Env } from "spacefn";

export const Greeting = Env.string("GREETING", { default: "Hello" });
export const MaxTodos = Env.int("MAX_TODOS", { default: 100 });
export const AppUrl = Env.url("APP_URL");
export const AuthSecret = Env.secret("AUTH_SECRET");
```

`yield* MaxTodos` reads the value, already a number. Every variable is checked when the app starts: a missing or invalid one stops it with an `ENV_INVALID` error that names the variable, instead of failing later on some request.

| Helper                                | Value                                                     |
| ------------------------------------- | --------------------------------------------------------- |
| `Env.string`, `Env.int`, `Env.number` | a string or a number                                      |
| `Env.boolean`, `Env.url`              | `true` or `false`, a `URL`                                |
| `Env.secret`                          | a `Redacted` string, so it never shows up in logs         |
| `Env.schema(name, schema)`            | any Effect Schema that decodes from the variable's string |

Each takes `{ default }`, or `{ optional: true }` for a value that is `undefined` when unset (`Env.secret` takes only `optional`). Locally the values come from `.env`; deployed, from the environment. See [`.env`](8-env.md).

[Crypt](../6-guides/6-services.md#encryption)'s key is a variable too. Export it to use it: `export const AppKey = Crypt.Key;`, and `space key:generate` writes `APP_KEY` to `.env`.

## `db.ts`

One Resource per database. Its migrations, queries and seed are in [`database/<name>/`](1-database.md), and `space gen` puts its queries on the export, so code calls `Main.listTodos()`:

```ts [config/db.ts]
import { Database } from "spacefn";

export const Main = Database.make("main", { dialect: "postgres" });
```

A Postgres database is at `DATABASE_URL`, which Laravel Cloud sets when you attach one, and another one at `DATABASE_URL_<NAME>` (`DATABASE_URL_ANALYTICS`). Without one, it is [PGlite](https://pglite.dev) in `.space/`, so local work and tests need no server.

| Option      | Values                                                                                                        |
| ----------- | ------------------------------------------------------------------------------------------------------------- |
| `dialect`   | `postgres`, or `sqlite` (the default, through libSQL at `DB_<NAME>_URL`, a file in `.space/data` without one) |
| `migrateOn` | `startup` (the default): pending migrations run as the app starts. `call`: only when you run `Main.migrate()` |
| `open`      | `startup` (the default): the entry opens it. `manual`: your code opens it, as for one database per tenant     |

A name is lowercase letters, digits and `-`, starting with a letter.

## `queue.ts`

A queue is a Resource that [Jobs](../6-guides/7-jobs.md) run on:

```ts [config/queue.ts]
import { Queue } from "spacefn";

export const Reminders = Queue.make("reminders");
```

A name is lowercase letters, digits and `-`. It can't end in `-failed`: `reminders-failed` is where the Jobs of `reminders` go when they've used up their tries. The queues are in Redis at `REDIS_URL`, and in memory without it.

A Job names its queue, and the entry lists the Job in its `jobs`. The schedule is not a Resource; it is in [`app/entry.ts`](1-app/1-entry.md).

## `storage.ts`

A bucket holds files, such as the attachments of a todo:

```ts [config/storage.ts]
import { Bucket } from "spacefn";

export const Attachments = Bucket.make("attachments");
```

Your code reads and writes it with `yield* Attachments.put(key, bytes)` and friends. It is object storage at `AWS_BUCKET`, as Laravel Cloud sets it, and a folder in `.space/data` without it. See [Services](../6-guides/6-services.md).

## `observe.ts`

A dashboard of the app's requests, errors and logs. It runs as a second app, which this one reports to:

```ts [config/observe.ts]
import { Env } from "spacefn";
import { Observe } from "spacefn/observe";

export const Dashboard = Observe.make("observe", { token: Env.secret("OBSERVE_TOKEN") });
```

It is opt-in: without it, logs go to stdout as JSON, which Laravel Cloud shows. See [Observe](../6-guides/10-observe.md).

## On Cloudflare

An app that deploys to Cloudflare declares its Resources in [`infra/`](../8-cloudflare/2-infra.md) instead, beside the Stack in `infra/app.ts`, and each App lists the ones it uses.
