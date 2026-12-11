---
icon: adjustments
---

# Configuration

What the app is made of is declared in `config/`: its variables, databases, queues, buckets and schedules. The tools' settings are in `configs/`, in each tool's own format, so what you know about Vite, Vitest and TypeScript applies as is. spacefn adds a plugin, not a config format of its own.

## `config/`

Each file exports Resources, and the app uses every Resource exported. The app's name is the `name` in `package.json`. See [`config/`](../4-folders/0-config.md).

```ts [config/db.ts]
import { Database } from "spacefn";

export const Main = Database.make("main", { dialect: "postgres" });
```

A Cloudflare app declares a Stack in `infra/app.ts` instead; see [Cloudflare](../8-cloudflare/index.md).

## `config/env.ts`

The variables the app reads, one Resource each, checked when it starts:

```ts [config/env.ts]
import { Env } from "spacefn";

export const Greeting = Env.string("GREETING", { default: "Hello" });
export const MaxTodos = Env.int("MAX_TODOS", { default: 100 });
export const Debug = Env.boolean("DEBUG", { optional: true });
export const AppUrl = Env.url("APP_URL");
export const ResendKey = Env.secret("RESEND_API_KEY");
```

Why a Resource per variable, and not `process.env`? So a typo is a type error, a missing value fails at start instead of mid-request, and `space gen` lists each one in `.env.example`.

Read one with `yield* Greeting`. A secret is `Redacted`, so it never shows up in logs; `Redacted.value(yield* ResendKey)` reads it. `Env.schema(name, schema)` takes any Effect Schema that decodes from a string. A missing or invalid variable stops the app at start with an error naming it.

## `configs/vite.ts`

The app's Vite config, with spacefn as a plugin:

```ts [configs/vite.ts]
import { space } from "spacefn/vite";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [space()] });
```

When Vite starts (`space dev`, `space build`, `bun run test`), the plugin loads `config/`, writes `.space/` from `app/`, then serves and builds the app. Add your own plugins and options beside it, as in any Vite project. `configs/vitest.ts` merges it, so tests run with the same plugins.

Imports such as `#lib/...` are declared in `package.json`; see [Conventions](../2-conventions.md#imports).

## `.env` files

| File           | Read by                                                             |
| -------------- | ------------------------------------------------------------------- |
| `.env`         | `space dev`, `space serve`, `space migrate` and `console/`, locally |
| `.env.example` | Nobody: `space gen` writes it, listing every declared variable      |

Deployed, the app reads the host's environment, and a variable already in the environment wins over `.env`. Commit `.env.example`, never `.env`. The variables spacefn reads itself, such as `DATABASE_URL` and `REDIS_URL`, are listed in [`.env`](../4-folders/8-env.md).
