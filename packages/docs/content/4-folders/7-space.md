---
title: .space/
icon: wand
---

# .space/

What spacefn generates from `app/`: plain TypeScript you can read, but never edit. `space gen` writes it, `npm install` runs that, and `space dev` rewrites it on every change. It's in `.gitignore`.

```txt
.space/
├── manifest.ts         the routes, middleware, queues, crons and databases, as data
├── db/
│   └── main.ts         MainDb: the typed queries and schema of database/main/
├── ui/                 when app/routes/ has Effect UI pages
│   ├── routes.ts       AppRoute: the pages' routes, by name
│   ├── app.ts          App: the root that shows the current route's page
│   ├── api.ts          the files beside *.server.ts files, whose queries and commands the browser calls
│   ├── client.ts       the browser entry, hydrating App
│   └── server.ts       what the server renders with, and the *.server.ts implementations
├── assets.d.ts         the names assets(...) accepts, from app/assets/
├── entry.ts            the Platform's entry, running app/entry.ts
├── apps.d.ts           what each App's code needs, so App.make checks its uses
├── infra.json          what the deploy reads besides infra/app.ts: Durable Objects, workflows
├── vite.config.ts      points Vite at configs/vite.ts
└── data/               local databases and blobs under space dev (Node)
```

You import these:

| Import                | What it gives                                 |
| --------------------- | --------------------------------------------- |
| `#space/manifest.ts`  | `manifest`, for `app(...)` and `testApp(...)` |
| `#space/db/<name>.ts` | the database class, such as `MainDb`          |
| `#space/ui/routes.ts` | `AppRoute`, for an Effect UI page's links     |

If something in it looks wrong, the cause is in `app/`, `infra/` or `configs/`: fix it there and run `space gen`, which reports errors with the file and a hint. `space clean` deletes it, keeping the local data.
