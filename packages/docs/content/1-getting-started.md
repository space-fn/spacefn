---
icon: flag
---

# Getting started

## Create an app

```sh
npm create spacefn@latest my-app
```

It asks where the app runs: **Cloudflare** (Workers, D1, KV, R2, Queues, Durable Objects) or **Node** (one Docker container, with local SQLite files or a remote libSQL database). Pass `--target cloudflare` or `--target bun` (Node) to skip the question. You can change it later: it's the `platform` in `infra/app.ts`.

```sh
cd my-app
cp .env.example .env
npm install        # also runs `space gen`
npm run dev
```

The new app is a small todo list: an [Effect UI](6-guides/4-frontend.md#effect-ui) page with a form, a SQLite table, and a list that updates live in every open tab, plus a counter page. Open the URL `npm run dev` prints.

You need Node 22 or later. A Node app also needs [Bun](https://bun.sh), which its server runs on,, and Docker to deploy. If something doesn't start, run `npx space doctor`: it checks all of this and says what to install.

## What's in it

`app/` holds what spacefn reads, and its files only connect the code in `modules/` and `lib/`:

```txt
my-app/
├── infra/
│   ├── app.ts                  the Stack: the App, what it uses, and its Platform
│   ├── env.ts                  the variables the app reads
│   └── db.ts                   the database, main
├── app/
│   ├── entry.ts                what runs with the rest: services, middleware, onError
│   ├── head.ts                 the head every page starts from: lang, title, favicon
│   ├── routes/
│   │   ├── index.ts            the page at /: an Effect UI component on the todos' queries
│   │   ├── counter.ts          the page at /counter: state in the browser only
│   │   ├── health.ts           GET /health
│   │   └── _middleware.ts      refuses cross-site posts, on every request
│   ├── db/
│   │   └── main/
│   │       ├── migrations/     the schema, in SQL
│   │       └── queries/        one SQL query per file, typed for you
│   └── assets/
│       └── site.css            the stylesheet entry, loaded on every page
├── modules/
│   └── todos/
│       ├── todos.ts            what the app does with todos: list, add, toggle
│       ├── api.ts              the page's queries and commands, declared
│       ├── api.server.ts       what they run on the server
│       ├── todos.css           their styles, imported by app/assets/site.css
│       └── todos.test.ts       the feature tested in memory
├── lib/
│   └── ui/
│       └── base.css            the design tokens and base styles
├── public/
│   └── favicon.svg             served as it is, at /favicon.svg
├── configs/
│   ├── vite.ts                 the Vite config, with spacefn's plugin
│   ├── vitest.ts
│   ├── tsconfig.json
│   └── Dockerfile              the image a Node deploy builds (Node only)
└── .space/                     generated; don't edit or commit it
```

Add a file to `app/routes/` and it is a page or a route; add one to `app/db/main/queries/` and `MainDb.yourQuery()` exists. `npm run dev` regenerates `.space/` as you go. See [Conventions](2-conventions.md).

## Change something

Add a query, `app/db/main/queries/clear-done.sql`. Its file name makes it `clearDone`:

```sql
DELETE FROM todos WHERE done = 1;
```

Then what it means for the feature, in `modules/todos/todos.ts`:

```ts
/** Deletes the done todos, and tells every open page. */
export const clearDone = MainDb.clearDone().pipe(Effect.andThen(Bus.publish(TOPIC, "changed")));
```

Declare it as a command the page can run, in `modules/todos/api.ts`:

```ts
export class ClearDone extends Command.Service<ClearDone>()("todos/ClearDone", {}) {}
```

implement it in `modules/todos/api.server.ts`, beside the others:

```ts
ClearDone.toLayer(serve(() => Todos.clearDone)),
```

and give the page a button that runs it, in `app/routes/index.ts`: a message, `ClickedClearDone: {}`, its update, `ClickedClearDone: ($) => $.run(ClearDone.make({}))`, and in the view:

```ts
h.button.on("click", Message.ClickedClearDone()).children("Clear done"),
```

The list updates in every open tab, because `clearDone` publishes on the todos' topic. The editor knows `clearDone` exists because `space gen` typed it from the SQL.

## Test and deploy

```sh
npm test           # every *.test.ts in app/, modules/ and lib/
npm run deploy     # stage `prod`
```

`deploy` runs `infra/app.ts`, the Stack: an Alchemy stack. On Cloudflare it creates the D1 database, the queues and the rest in your account; Alchemy asks you to sign in the first time. On Node it builds an image with `configs/Dockerfile` and runs it in Docker. See [Deploying](5-deployment/index.md).
