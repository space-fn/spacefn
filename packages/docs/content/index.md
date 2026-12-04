---
icon: home
---

# Introduction

spacefn builds full-stack TypeScript apps from folders of convention files, on [Effect](https://effect.website). The same app runs on **Cloudflare Workers** or on **Node** (in Docker). You write routes, pages, SQL and jobs; spacefn generates the wiring into `.space/`, and the `space` CLI runs, builds and deploys it.

Start with [Getting started](1-getting-started.md) and [Conventions](2-conventions.md), then read what you need. [Best practices](3-best-practices.md) says how to keep an app easy to change as it grows.

**Folders.** A page for each folder and file of an app, to browse like a map: [`infra/`](4-folders/0-infra.md), [`app/`](4-folders/1-app/index.md) and its [`entry.ts`](4-folders/1-app/1-entry.md), [`routes/`](4-folders/1-app/2-routes.md), [`assets/`](4-folders/1-app/6-assets.md), [`durable-objects/`](4-folders/1-app/7-durable-objects.md) and [`workflows/`](4-folders/1-app/8-workflows.md); then [`database/`](4-folders/1-database.md), [`modules/`](4-folders/2-modules.md), [`lib/`](4-folders/3-lib.md), [`public/`](4-folders/4-public.md), [`docs/`](4-folders/5-docs.md), [`configs/`](4-folders/6-configs.md), [`.space/`](4-folders/7-space.md), [`.env`](4-folders/8-env.md) and [`package.json`](4-folders/9-package-json.md). [See them all](4-folders/index.md).

**Deployment**

| Page                                               | What it covers                                                             |
| -------------------------------------------------- | -------------------------------------------------------------------------- |
| [Deployment](5-deployment/index.md)                | `space deploy`, stages, telemetry                                          |
| [Cloudflare](5-deployment/1-cloudflare.md)         | What a deploy creates, domains, local dev                                  |
| [Node](5-deployment/2-node.md)                     | The processes, the image, Fly, Railway, Hetzner, Kubernetes                |
| [AWS](5-deployment/3-aws.md)                       | Lambda, DynamoDB, S3, SQS, EventBridge, databases                          |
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
| [Services](6-guides/6-services.md)                  | Kv, Blob, Queue, Bus and RateLimiter, and what backs them per Platform    |
| [Jobs, Events and the schedule](6-guides/7-jobs.md) | Background Jobs, Events, scheduled tasks and Mail                         |
| [Auth](6-guides/8-auth.md)                          | make:auth, sessions, passwords, rate limiting, TOTP, signed tokens, OAuth |
| [Testing](6-guides/9-testing.md)                    | Testing modules, pages and routes in memory                               |

**Reference**

| Page                                          | What it covers                                                  |
| --------------------------------------------- | --------------------------------------------------------------- |
| [Configuration](7-reference/1-config.md)      | `infra/app.ts`, `infra/env.ts`, `configs/vite.ts`, `.env` files |
| [CLI](7-reference/2-cli.md)                   | Every `space` command                                           |
| [Writing docs](7-reference/3-writing-docs.md) | Your app's own `docs/`, in the same reader                      |

**Examples.** Every convention here is shown in full by an app in the repo's `examples/`, tested and shipped with these docs in `node_modules/spacefn-docs/examples/`: the starters, Tailwind, Lightning CSS and a database per shop on Effect UI pages, and Datastar with Rocket.

You need to know a little Effect: handlers are `Effect`s, and you get a service with `yield*` inside `Effect.gen`. Effect's own docs cover the rest.

The VS Code extension (`wai-lin.vscode-spacefn`) checks SQL against your migrations, checks Datastar attributes and signals in `` html`...` `` templates, and checks and completes their CSS. It completes the Kit's `ui-*` classes, variants and theme tokens, goes from a route to its Page or from a Query to its handler, and runs `space` commands through your package manager. See the [Editor](6-guides/12-editor.md) guide.
