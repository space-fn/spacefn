---
title: .space/
icon: wand
---

# .space/

`.space/` is what spacefn generates from your folders: `app/`, `database/`, `infra/` and the `*.server.ts` files in `modules/` and `lib/`. It's plain TypeScript you can read, but never edit, because the next `space gen` writes it again.

Three things write it: `space gen`, the `postinstall` script after your dependencies install, and `space dev` on every change. It's in `.gitignore`, so it's never committed.

Why generate code at all? So that what spacefn finds in your folders has types: a misspelt asset name, a query given the wrong params or an App that misses a Resource in its `uses` is a type error in your editor, not a failure at runtime.

```txt
.space/
├── manifest.ts         the routes, middleware, Resources and databases, as data
├── db/
│   └── main.ts         MainDb: the typed queries and schema of database/main/
├── ui/                 when app/routes/ has Effect UI pages
│   ├── routes.ts       AppRoute: the pages' routes, by name
│   ├── app.ts          App: the root that shows the current route's page
│   ├── api.ts          the Queries and Commands the browser calls
│   ├── client.ts       the browser entry, hydrating App
│   └── server.ts       what the server renders with, and the *.server.ts implementations
├── entry.ts            Cloudflare: the Worker, running app/entry.ts
├── app.ts, server.ts   Node: the app under space dev, and the production server
├── app.ts, lambda.ts   AWS: the app under space dev, and the Lambda handler
├── api.d.ts            the Queries and Commands every App's code can call
├── assets.d.ts         the names assets(...) accepts, from app/assets/
├── lang.d.ts           the translation keys, from app/lang/
├── apps.d.ts           what each App's code needs, so App.make checks its uses
├── infra.json          what a deploy reads besides infra/app.ts: Durable Objects, Workflows
├── vite.config.ts      points Vite at configs/vite.ts
├── observe/            the Observe App's own files, when the Stack has one
└── data/               local databases and files under space dev, on Node and AWS
```

With [several Apps](../6-guides/14-apps.md), each App has its own folder of these, `.space/<app>/`, beside the shared `db/`.

## What you import

| Import                | What it gives                             |
| --------------------- | ----------------------------------------- |
| `#space/manifest.ts`  | `manifest`, for `app(...)` in the entry   |
| `#space/db/<name>.ts` | the database, such as `MainDb`            |
| `#space/ui/routes.ts` | `AppRoute`, for an Effect UI page's links |

```ts [modules/todos/todos.ts]
import MainDb from "#space/db/main.ts";

/** Marks a todo done, or not done, with database/main/queries/toggle-todo.sql. */
export const toggle = ({ id }: { readonly id: number }) => MainDb.toggleTodo({ id });
```

## When it looks wrong

The cause is in `app/`, `database/`, `infra/` or `configs/`. Fix it there and run `space gen`: it names the file and gives a hint. `space clean` deletes `.space/` and the builds in `dist/`, but keeps `.space/data/`, your local data.
