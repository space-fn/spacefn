---
title: infra/
icon: building-factory-2
---

# infra/

What the app is made of: its **Resources** (variables, databases, queues), its **Apps** and the **Platform** they run on. Each file is plain TypeScript that declares things; nothing in it runs a request.

```txt
infra/
├── app.ts       the Stack: its Apps, what each uses, and the Platform
├── env.ts       the variables the Apps read
├── db.ts        the databases
├── queue.ts     the queues Jobs run on
└── storage.ts   the buckets
```

Only `app.ts` is required, as `space dev` and `space deploy` run it. The other names are a habit, not a rule: a Resource can be declared in any file `app.ts` imports.

## `env.ts`

One Resource per variable, with its type. `yield* Greeting` reads its value, checked when the App starts:

```ts [infra/env.ts]
import { Env } from "spacefn";

export const Greeting = Env.string("GREETING", { default: "Hello" });
export const MaxTodos = Env.int("MAX_TODOS", { default: 100 });
export const SiteUrl = Env.url("SITE_URL");
export const StripeKey = Env.secret("STRIPE_KEY");
```

| Helper                                | Value                                              |
| ------------------------------------- | -------------------------------------------------- |
| `Env.string`, `Env.int`, `Env.number` | a string or a number                               |
| `Env.boolean`, `Env.url`              | `true`/`false`, a `URL`                            |
| `Env.secret`                          | `Redacted`, so it never shows up in logs or errors |
| `Env.schema(name, schema)`            | any Effect Schema that decodes from a string       |

Each takes `{ default }` or `{ optional: true }` (the value is then `undefined` when unset). A missing or invalid value stops the App at start with an error naming the variable. The values come from `.env` files; see [`.env`](8-env.md).

## `db.ts`

One Resource per database. Its folder in [`database/<name>/`](1-database.md) holds the migrations, queries and seed:

```ts [infra/db.ts]
import { Database } from "spacefn";

export const Main = Database.make("main", { driver: "d1", migrateOn: "startup" });
```

| Option      | Values                                                                                                |
| ----------- | ----------------------------------------------------------------------------------------------------- |
| `driver`    | `d1` or `durable-object` (Cloudflare), `libsql` (both). Default: `d1` on Cloudflare, `libsql` on Node |
| `migrateOn` | `startup` (the default): pending migrations run as the App starts. `call`: you run them               |
| `open`      | `startup` (the default): the entry opens it. `manual`: your code does, for one per tenant             |

## `queue.ts`

A queue is a Resource too:

```ts [infra/queue.ts]
import { Queue } from "spacefn";

export const Emails = Queue.make("emails");
```

Names are lowercase letters, digits and `-`, starting with a letter. A Job names the queue it runs on, and the entry of the App that runs it lists it in `jobs`. The schedule is not a Resource: it is in [`app/entry.ts`](1-app/1-entry.md). See [Jobs, Events and the schedule](../6-guides/7-jobs.md).

## `app.ts`

The **Stack**: its Apps, and where they run. Each App lists every Resource it uses, and gets only those: an App that doesn't list `StripeKey` never receives its value.

```ts [infra/app.ts]
import { App } from "spacefn";
import { Cloudflare } from "spacefn/cloudflare";
import { Stack } from "spacefn/infra";

import { Main } from "./db.ts";
import { Greeting, StripeKey } from "./env.ts";
import { Emails } from "./queue.ts";

export const Web = App.make("web", { uses: [Greeting, StripeKey, Main, Emails] });

export default Stack.make("todo", { platform: Cloudflare, apps: [Web] });
```

| Field      | What it holds                                                      |
| ---------- | ------------------------------------------------------------------ |
| `uses`     | Every Resource the App's code reads, dispatches to or runs Jobs on |
| `platform` | A Platform for this App alone; the Stack's otherwise               |
| `lang`     | The default Locale and where a request's Locale comes from         |
| `routes`   | The App's folder: `app`, or `app/<name>` among several             |

`uses` is checked by TypeScript: when the App's routes, `*.server.ts` files or entry yield a Resource it doesn't list, or its entry's `jobs` run on a queue it doesn't list, `App.make` is a type error naming what's missing. `space gen` writes `.space/apps.d.ts`, which tells TypeScript what each App's code needs.

The Platform is `Cloudflare` from `spacefn/cloudflare`, `Node` from `spacefn/node` (`Node.make({ port })` for another port) or `Aws` from `spacefn/aws`. The Stack is an Alchemy stack, so `space deploy` runs `alchemy deploy infra/app.ts`; see [Infrastructure](../5-deployment/4-infrastructure.md).

## More than one App

A Stack of several Apps keeps each one's code in `app/<name>/`, with its own `entry.ts`, `routes/` and `lang/`:

```ts [infra/app.ts]
export const Web = App.make("web", { uses: [Main, Emails] });
export const Worker = App.make("worker", { uses: [Main, Emails] });

export default Stack.make("shop", { platform: Node, apps: [Web, Worker] });
```

A Resource two Apps list, such as `Main`, is created once and shared. See [Several Apps](../6-guides/14-apps.md).
