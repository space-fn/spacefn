---
icon: home
---

# Introduction

**Write the app. spacefn writes the wiring.**

spacefn is a full-stack TypeScript framework built on [Effect](https://effect.website). You write pages, HTTP endpoints, SQL, background jobs and tests in folders with fixed names. spacefn reads those folders and writes the wiring for you into `.space/`. The `space` CLI then runs, tests, builds and deploys the app.

The same app runs on **Cloudflare Workers** or on **Bun** (in Docker). You pick one in `infra/app.ts`, and your app code doesn't change.

**Where to start.** Read [Getting started](1-getting-started.md) to make an app and change it, then [Conventions](2-conventions.md) for the rules. After that, read what you need. [Best practices](3-best-practices.md) says how to keep an app easy to change as it grows.

**One app throughout.** The examples on these pages build on the todo app that `npm create spacefn` makes. They add what a real app needs, one page at a time: users who sign in, reminders sent by a background Job, attachments in a Blob store. So code on one page fits with code on the next.

**Folders.** A page for each folder and file of an app, to browse like a map: [`infra/`](4-folders/0-infra.md), [`app/`](4-folders/1-app/index.md) and its [`entry.ts`](4-folders/1-app/1-entry.md), [`routes/`](4-folders/1-app/2-routes.md), [`assets/`](4-folders/1-app/6-assets.md), [`durable-objects/`](4-folders/1-app/7-durable-objects.md), [`workflows/`](4-folders/1-app/8-workflows.md) and [`public/`](4-folders/1-app/9-public.md); then [`database/`](4-folders/1-database.md), [`modules/`](4-folders/2-modules.md), [`lib/`](4-folders/3-lib.md), [`docs/`](4-folders/5-docs.md), [`configs/`](4-folders/6-configs.md), [`.space/`](4-folders/7-space.md), [`.env`](4-folders/8-env.md) and [`package.json`](4-folders/9-package-json.md). [See them all](4-folders/index.md).

**Deployment**

| Page                                               | What it covers                                                             |
| -------------------------------------------------- | -------------------------------------------------------------------------- |
| [Deployment](5-deployment/index.md)                | `space deploy`, stages, telemetry                                          |
| [Cloudflare](5-deployment/1-cloudflare.md)         | What a deploy creates, domains, local dev                                  |
| [Bun](5-deployment/2-bun.md)                       | The processes, the image, Fly, Railway, Hetzner, Kubernetes                |
| [Infrastructure](5-deployment/4-infrastructure.md) | `infra/app.ts`, `Stack`, Platforms, `variables`, state                     |
| [CI/CD](5-deployment/5-ci-cd.md)                   | Cloudflare tokens and dashboard, GitHub Actions, GitLab CI, preview stages |

**Guides**

| Page                                                | What it covers                                                            |
| --------------------------------------------------- | ------------------------------------------------------------------------- |
| [The entry](6-guides/1-entry.md)                    | `app/entry.ts`: services, middleware, extra routes, `onError`             |
| [Routes and middleware](6-guides/2-routes.md)       | HTTP endpoints, reading input, errors, middleware, CSRF                   |
| [Pages](6-guides/3-pages.md)                        | Pages: params, access, Queries and Commands, Datastar pages               |
| [Frontend](6-guides/4-frontend.md)                  | Effect UI pages, server queries and commands, the head, CSS               |
| [Database](6-guides/5-database.md)                  | Migrations, typed SQL queries, drivers, a database per tenant             |
| [Services](6-guides/6-services.md)                  | Kv, Blob, Queue, Bus, rate limits, and what backs them per Platform       |
| [Jobs, Events and the schedule](6-guides/7-jobs.md) | Background Jobs, Events, scheduled tasks and Mail                         |
| [Auth](6-guides/8-auth.md)                          | make:auth, sessions, passwords, rate limiting, TOTP, signed tokens, OAuth |
| [Testing](6-guides/9-testing.md)                    | Testing modules, pages and routes in memory                               |
| [Observe](6-guides/10-observe.md)                   | The dashboard of requests, errors, SQL, Jobs and logs                     |
| [Kit](6-guides/11-kit.md)                           | spacefn's UI components and the App's theme                               |
| [Editor](6-guides/12-editor.md)                     | The VS Code extension                                                     |
| [I18n](6-guides/13-i18n.md)                         | Lang files, Translated columns and Locales                                |
| [Several Apps](6-guides/14-apps.md)                 | A Stack of several Apps sharing code and Resources                        |

**Reference**

| Page                                            | What it covers                                                  |
| ----------------------------------------------- | --------------------------------------------------------------- |
| [Configuration](7-reference/1-config.md)        | `infra/app.ts`, `infra/env.ts`, `configs/vite.ts`, `.env` files |
| [CLI](7-reference/2-cli.md)                     | Every `space` command                                           |
| [Writing docs](7-reference/3-writing-docs.md)   | Your app's own `docs/`, in the same reader                      |
| [Errors](7-reference/4-errors.md)               | Every error code spacefn prints, and what to do about it        |
| [How spacefn works](7-reference/5-internals.md) | Codegen, the Vite plugin, the wiring and a request's path       |

**Examples.** Every convention here is shown in full by an app in the repo's `examples/`, tested and shipped with these docs in `node_modules/spacefn-docs/examples/`: the starters, Tailwind, Lightning CSS and a database per shop on Effect UI pages, and Datastar with Rocket.

**What you need to know.** TypeScript, and a little Effect. In spacefn, every handler returns an `Effect`: a description of work that may fail with a typed error. Inside `Effect.gen(function* () { ... })`, `yield*` runs another Effect and gives you its value, or a service such as the database. That is most of what the examples use:

```ts [modules/todos/todos.ts]
import { Effect } from "effect";

import { Todo } from "./models.ts";

/** The titles of the todos left to do. */
export const openTitles = Effect.gen(function* () {
	const todos = yield* Todo.query().where(Todo.done.eq(false)).get();
	return todos.map((todo) => todo.title);
});
```

Effect's [own docs](https://effect.website/docs) cover the rest.

The VS Code extension (`wai-lin.vscode-spacefn`) checks SQL against your migrations, checks Datastar attributes and signals in `` html`...` `` templates, and checks and completes their CSS. It completes the Kit's `ui-*` classes, variants and theme tokens, goes from a route to its Page or from a Query to its handler, and runs `space` commands through your package manager. See the [Editor](6-guides/12-editor.md) guide.
