---
title: infra/
icon: building-factory-2
---

# infra/

`infra/` says what the app is made of: its **Resources** (env variables, databases, queues, buckets), its **Apps**, and the **Platform** they run on. Each file only declares things. Nothing in it handles a request.

Why a folder of its own? Because both sides read it. Your code reads a Resource with `yield*`, and `space deploy` reads the same Resource to create it in your account. So the database your code uses and the one that gets deployed can't drift apart.

```txt
infra/
├── app.ts       the Stack: its Apps, what each uses, and the Platform
├── env.ts       the env variables the Apps read
├── db.ts        the databases
├── queue.ts     the queues Jobs run on
├── storage.ts   the buckets
└── observe.ts   the Observe dashboard
```

Only `app.ts` is required: `space dev` and `space deploy` run it. The other names are a habit, not a rule. A Resource can be declared in any file `app.ts` imports.

## `env.ts`

One Resource per variable, with its type:

```ts [infra/env.ts]
import { Env } from "spacefn";

export const Greeting = Env.string("GREETING", { default: "Hello" });
export const MaxTodos = Env.int("MAX_TODOS", { default: 100 });
export const AppUrl = Env.url("APP_URL");
export const AuthSecret = Env.secret("AUTH_SECRET");
```

`yield* MaxTodos` reads the value, already a number. Every variable an App uses is checked when the App starts: a missing or invalid one stops it with an `ENV_INVALID` error that names the variable, instead of failing later on some request.

| Helper                                | Value                                                     |
| ------------------------------------- | --------------------------------------------------------- |
| `Env.string`, `Env.int`, `Env.number` | a string or a number                                      |
| `Env.boolean`, `Env.url`              | `true` or `false`, a `URL`                                |
| `Env.secret`                          | a `Redacted` string, so it never shows up in logs         |
| `Env.schema(name, schema)`            | any Effect Schema that decodes from the variable's string |

Each takes `{ default }`, or `{ optional: true }` for a value that is `undefined` when unset (`Env.secret` takes only `optional`). In development the values come from `.env`; see [`.env`](8-env.md).

## `db.ts`

One Resource per database. Its migrations, queries and seed are in [`database/<name>/`](1-database.md):

```ts [infra/db.ts]
import { Database } from "spacefn";

export const Main = Database.make("main");
```

With no options, it's SQLite: D1 on Cloudflare, libSQL (a local file, or a server) on Node and AWS. For Postgres, say so:

```ts [infra/db.ts]
export const Analytics = Database.make("analytics", { dialect: "postgres", driver: "neon" });
```

| Option      | Values                                                                                                                                    |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `dialect`   | `sqlite` (the default) or `postgres`                                                                                                      |
| `driver`    | SQLite: `d1`, `durable-object` (Cloudflare only) or `libsql`. Postgres: `postgres` (any server at `<BINDING>_URL`, the default) or `neon` |
| `migrateOn` | `startup` (the default): pending migrations run as the App starts. `call`: only when you run `MainDb.migrate()`                           |
| `open`      | `startup` (the default): the entry opens it. `manual`: your code opens it, as for one database per tenant                                 |

A name is lowercase letters, digits and `-`, starting with a letter. The runtime binding is `DB_` and the name in capitals: `DB_MAIN`.

## `queue.ts`

A queue is a Resource that [Jobs](../6-guides/7-jobs.md) run on:

```ts [infra/queue.ts]
import { Queue } from "spacefn";

export const Reminders = Queue.make("reminders");
```

A name is lowercase letters, digits and `-`. It can't end in `-failed`: `reminders-failed` is where the Jobs of `reminders` go when they've used up their tries.

A Job names its queue, and the App that runs the Job lists it in its entry's `jobs`. The schedule is not a Resource; it is in [`app/entry.ts`](1-app/1-entry.md).

## `storage.ts`

A bucket holds files, such as the attachments of a todo:

```ts [infra/storage.ts]
import { Bucket } from "spacefn";

export const Attachments = Bucket.make("attachments");
```

Your code reads and writes it with `yield* Attachments.put(key, bytes)` and friends. It's R2 on Cloudflare, S3 on AWS and a folder on Node. See [Services](../6-guides/6-services.md).

## `observe.ts`

The new app comes with a dashboard of its requests, errors and logs. It is an App of its own, which the others report to when their `uses` lists it:

```ts [infra/observe.ts]
import { Env } from "spacefn";
import { Observe } from "spacefn/observe";

export const Dashboard = Observe.make("observe", { token: Env.secret("OBSERVE_TOKEN") });
```

See [Observe](../6-guides/10-observe.md).

## `app.ts`

The **Stack**: its Apps, and the Platform they run on. Each App lists in `uses` every Resource its code reads, and it gets only those. An App that doesn't list `AuthSecret` never receives its value.

```ts [infra/app.ts]
import { App } from "spacefn";
import { Cloudflare } from "spacefn/cloudflare";
import { Stack } from "spacefn/infra";

import { Main } from "./db.ts";
import { AppUrl, AuthSecret, Greeting } from "./env.ts";
import { Dashboard } from "./observe.ts";
import { Reminders } from "./queue.ts";
import { Attachments } from "./storage.ts";

export const Web = App.make("web", {
	uses: [Greeting, AppUrl, AuthSecret, Main, Reminders, Attachments, Dashboard],
});

export default Stack.make("todo", { platform: Cloudflare, apps: [Web, Dashboard] });
```

`uses` is checked by TypeScript. When the App's routes, `*.server.ts` files or entry read a Resource that `uses` doesn't list, `App.make` is a type error that names it and the files that need it:

```txt
Property '"uses is missing"' is missing in type '{ uses: [...] }' but required in type
'{ readonly "uses is missing": { readonly "database:main": "app/routes/index.ts" | "modules/todos/api.server.ts" } }'.
```

(`space gen` writes `.space/apps.d.ts`, which tells TypeScript what each file of each App needs.)

`App.make(name, options)`:

| Option     | What it holds                                                                                   |
| ---------- | ----------------------------------------------------------------------------------------------- |
| `uses`     | Every Resource the App's code reads, dispatches to or runs Jobs on                              |
| `platform` | A Platform for this App alone, instead of the Stack's                                           |
| `lang`     | The default Locale, and where a request's Locale comes from; see [I18n](../6-guides/13-i18n.md) |
| `routes`   | The App's folder: `app` for one App, `app/<name>` among several                                 |

`Stack.make(name, options)`:

| Option     | What it holds                                                                               |
| ---------- | ------------------------------------------------------------------------------------------- |
| `platform` | Where the Apps run, unless one says otherwise                                               |
| `apps`     | The Apps to deploy                                                                          |
| `state`    | Where deploy state is kept, such as a shared store for CI. Default: the Platform's, on disk |
| `retain`   | The stages whose data outlives `space destroy`. Default `["prod"]`                          |

The Platform is one of:

- **`Cloudflare`** from `spacefn/cloudflare`: Workers, D1, KV, R2, Queues.
- **`Node`** from `spacefn/node`: a Docker container per App. `Node.make({ port: 8080 })` picks another port.
- **`Aws`** from `spacefn/aws`: Lambda. `Aws.make({ memory: "2 GB" })` gives each Function more memory.

The Stack is an [Alchemy](https://alchemy.run) stack, so `space deploy` runs `alchemy deploy infra/app.ts`. See [Infrastructure](../5-deployment/4-infrastructure.md).

## More than one App

A Stack can hold several Apps, such as a site and a separate admin. Each keeps its code in `app/<name>/`, with its own `entry.ts` and `routes/`:

```ts [infra/app.ts]
export const Web = App.make("web", { uses: [Main, Reminders] });
export const Admin = App.make("admin", { uses: [Main] });

export default Stack.make("todo", { platform: Node, apps: [Web, Admin] });
```

A Resource two Apps list, such as `Main`, is created once and shared. See [Several Apps](../6-guides/14-apps.md).
