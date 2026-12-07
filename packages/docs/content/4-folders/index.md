---
icon: folders
---

# Folders

A spacefn app is a folder, and where a file sits says what it is. This section has a page for each folder and file of an app: what goes in it, how its files are named, and an example. Read it like a map: when you wonder where something goes, or what a file you found is for, look it up here.

```txt
my-app/
├── infra/                   the Resources and the Stack: env, databases, queues, Apps
├── app/                     what spacefn reads: wiring only
│   ├── entry.ts             the services, Jobs, schedule, what wraps every request
│   ├── head.ts              the <head> every Effect UI page starts from
│   ├── theme.css            the Kit's colors and radius
│   ├── routes/              pages and HTTP endpoints, by URL
│   ├── assets/              browser entries, bundled by Vite
│   ├── lang/                translations, by locale
│   ├── public/              files served as they are at /
│   ├── durable-objects/     Durable Object classes (Cloudflare)
│   └── workflows/           Workflow classes (Cloudflare)
├── database/                one folder per database: migrations, SQL queries, seed
├── modules/                 one folder per feature: Models, logic, views, client code, tests
├── console/                 the app's own commands: console/a/b.ts is space a:b
├── lib/                     what features share: UI kit, helpers, services
├── docs/                    notes on this app, in the docs reader
├── configs/                 Vite, Vitest, TypeScript and Docker settings
├── .space/                  generated from infra/, app/ and database/; never edited
├── .env                     local variables; .env.<stage> for deploys
└── package.json             scripts, dependencies and #imports
```

| Folder or file                                       | What it is                                      |
| ---------------------------------------------------- | ----------------------------------------------- |
| [`infra/`](0-infra.md)                               | Resources, Apps and the Stack                   |
| [`app/`](1-app/index.md)                             | What spacefn reads, and nothing else            |
| [`app/entry.ts`](1-app/1-entry.md)                   | The app: services, Jobs, schedule, `onError`    |
| [`app/routes/`](1-app/2-routes.md)                   | A file per URL: pages, routes, `_middleware.ts` |
| [`app/assets/`](1-app/6-assets.md)                   | Scripts and stylesheets for the browser         |
| [`app/public/`](1-app/9-public.md)                   | Static files at fixed URLs                      |
| [`app/durable-objects/`](1-app/7-durable-objects.md) | Durable Objects, on Cloudflare                  |
| [`app/workflows/`](1-app/8-workflows.md)             | Workflows, on Cloudflare                        |
| [`database/`](1-database.md)                         | Databases: migrations, queries and seeds        |
| [`modules/`](2-modules.md)                           | The app's features                              |
| [`console/`](10-console.md)                          | Commands of the app's own, run by `space`       |
| [`lib/`](3-lib.md)                                   | Code the features share                         |
| [`docs/`](5-docs.md)                                 | The app's own docs                              |
| [`configs/`](6-configs.md)                           | Tool settings                                   |
| [`.space/`](7-space.md)                              | Generated code                                  |
| [`.env`](8-env.md)                                   | Variables for dev and for each deploy stage     |
| [`package.json`](9-package-json.md)                  | Scripts, dependencies, `#` imports              |

Only `infra/`, `app/` and `database/` have rules spacefn checks: `space gen` reads them, and stops with an error that names the file when one is wrong. `modules/` and `lib/` are a layout, not a rule. spacefn only looks in them for `*.server.ts` files, but the docs, the new app and the examples all use them, so every kind of code has one place to look; see [Best practices](../3-best-practices.md).
