---
icon: adjustments
---

# Configuration

What the app is made of is declared in `infra/`: its variables, databases, queues, schedules, Apps and Platform. The tools' settings are in `configs/`, in each tool's own format, so what you know about Vite, Vitest and TypeScript applies as is. spacefn adds a plugin, not a config format of its own.

## `infra/app.ts`

The Stack: its Apps, the Resources each uses, and the Platform they run on. `space dev` and `space deploy` run it. See [`infra/`](../4-folders/0-infra.md) and [Infrastructure](../5-deployment/4-infrastructure.md).

```ts [infra/app.ts]
import { App } from "spacefn";
import { Stack } from "spacefn/infra";
import { Node } from "spacefn/node";

import { Main } from "./db.ts";
import { Greeting } from "./env.ts";

export const Web = App.make("web", { uses: [Greeting, Main] });

export default Stack.make("todo", { platform: Node, apps: [Web] });
```

The Stack's name names the Worker, the container or the Function, and the deploy.

## `infra/env.ts`

The variables the Apps read, one Resource each, checked when an App starts:

```ts [infra/env.ts]
import { Env } from "spacefn";

export const Greeting = Env.string("GREETING", { default: "Hello" });
export const MaxTodos = Env.int("MAX_TODOS", { default: 100 });
export const Debug = Env.boolean("DEBUG", { optional: true });
export const AppUrl = Env.url("APP_URL");
export const ResendKey = Env.secret("RESEND_API_KEY");
```

Why a Resource per variable, and not `process.env`? So a typo is a type error, a missing value fails at start instead of mid-request, and each App gets only the variables it lists.

Read one with `yield* Greeting`. A secret is `Redacted`, so it never shows up in logs; `Redacted.value(yield* ResendKey)` reads it. `Env.schema(name, schema)` takes any Effect Schema that decodes from a string. A missing or invalid variable stops the App at start with an error naming it. An App gets a variable only when it lists it in `uses`.

## `configs/vite.ts`

The app's Vite config, with spacefn as a plugin:

```ts [configs/vite.ts]
import { space } from "spacefn/vite";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [space()] });
```

When Vite starts (`space dev`, `space build`, `npm test`), the plugin loads `infra/app.ts`, writes `.space/` from `app/`, then serves and builds the app for its Platform. Add your own plugins and options beside it, as in any Vite project. `configs/vitest.ts` merges it, so tests run with the same plugins.

Imports such as `#lib/...` are declared in `package.json`; see [Conventions](../2-conventions.md#imports).

## `.env` files

| File           | Read by                                              |
| -------------- | ---------------------------------------------------- |
| `.env`         | `space dev`, `space migrate` and `console/`          |
| `.env.<stage>` | `space deploy --stage <stage>` (default `.env.prod`) |

A deploy never reads `.env`, so local values can't reach production. Variables already in the environment, as CI sets them, are passed on too. Each App gets the variables it lists in `uses` (secrets as Worker secrets on Cloudflare), the `DB_<NAME>_URL` and `_AUTH_TOKEN` of its libSQL databases, the `DB_<NAME>_URL` of its Postgres ones, and `OTEL_EXPORTER_OTLP_ENDPOINT` and `_HEADERS`. Commit `.env.example`, never `.env`.
