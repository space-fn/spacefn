---
title: How spacefn works
description: Codegen, the Vite plugin, the wiring and a request's path, with diagrams
icon: cpu
---

# How spacefn works

You never have to read this page to build an app. It's for when you want to know what happens between saving a file in `app/` and a response reaching the browser: to debug something odd, to read spacefn's source, or because you're curious.

The short version: spacefn reads your folders, writes plain TypeScript into `.space/`, and your `app/entry.ts` turns that into one Effect program that a Platform (a Cloudflare Worker, or a Bun server) runs.

```mermaid
flowchart LR
  subgraph you ["You write"]
    A["app/ database/ modules/ config/"]
  end
  subgraph codegen ["Codegen"]
    B["scan → plan → render → write"]
  end
  subgraph generated ["Generated"]
    C[".space/ manifest.ts, db/, ui/, entry"]
  end
  subgraph runtime ["Runtime"]
    D["app/entry.ts: App.entry(manifest, …)"]
    E["Worker on Cloudflare / serve() on Bun"]
  end
  A --> B --> C --> D --> E
```

There is no runtime file scanning and no reflection. Everything spacefn learns from your folders is written down as code in `.space/` before anything runs, so your editor and `tsc` see it too.

## 1. Codegen: folders in, `.space/` out

Codegen is four steps, each a plain function in `spacefn/src/codegen/`:

```mermaid
flowchart TB
  S["scanApp<br/>list the files of app/, database/, modules/, lib/"] --> P
  P["planApp<br/>decide what each file is: route, Page, middleware,<br/>asset, Durable Object, Query, migration…<br/>and check it against config/"] --> R
  R["renderApp<br/>turn the plan into file contents:<br/>manifest.ts, db/*.ts, ui/*.ts, entry, *.d.ts, infra.json"] --> W
  W["writeGenerated<br/>write only the files that changed,<br/>remove the ones no longer made"]
```

| Step   | File          | What it does                                                                                                                                                              |
| ------ | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scan   | `scan-app.ts` | Lists files as plain data (`AppTree`). It reads no code, except running each database's migrations to learn the schema its queries are checked against.                   |
| Plan   | `plan.ts`     | Applies the [conventions](../2-conventions.md): `routes/products/[id].ts` is the path `/products/:id`, `_middleware.ts` wraps its folder, and so on. Bad names fail here. |
| Render | `render-*.ts` | Pure string building: one function per generated file.                                                                                                                    |
| Write  | `write.ts`    | Compares with what's on disk, so an unchanged file keeps its timestamp and Vite doesn't reload for nothing.                                                               |

Three things run it: `space gen`, `postinstall`, and `space dev`, which watches `app/`, `config/`, `configs/` and your other folders and runs it again on every change. The Vite plugin also runs it once when Vite starts, so a plain `vite build` or `vitest` is never stale.

What comes out is described in [.space/](../4-folders/7-space.md). The one file everything hangs on is `manifest.ts`: your routes, Pages, middleware, Queries and Commands, Resources and databases, as one typed object that imports your files.

```ts [.space/manifest.ts]
export const manifest = {
	name: "web",
	platform: "bun",
	ui: { pages: [{ path: "/", file: "app/routes/index.ts", tag: "Index" }], module: ui },
	api: [{ file: "modules/todos/api.server.ts", shared: apiShared0, server: apiServer0 }],
	middleware: [],
	resources: [Greeting, Main],
	db: [{ name: "main", driver: "libsql", binding: "DB_MAIN", module: db0 }],
} as const satisfies SpaceManifest;
```

Why a manifest of imports, not a list of paths? Because imports are bundled and type-checked. The Worker bundle contains exactly your routes, and a route that exports the wrong thing is a type error, not a 500.

## 2. The Vite plugin

`space()` in `configs/vite.ts` is three Vite plugins: `spacefn` (the core), `spacefn:kit` (icons and the dev-only `/__space` pages) and `spacefn:bun`.

```mermaid
flowchart TB
  V["Vite starts"] --> G["config hook:<br/>read config/, run codegen,<br/>learn the App's Platform, assets and UI entry"]
  G --> VM["virtual modules"]
  VM --> P1["spacefn/platform → spacefn/internal/cloudflare<br/>or spacefn/internal/bun (memory Platform under Vitest)"]
  VM --> P2["spacefn/assets → the script and link tags<br/>of each app/assets/ entry"]
  G --> D{"Platform?"}
  D -- Cloudflare --> CF["Alchemy runs Vite with Cloudflare's plugin:<br/>.space/entry.ts runs in workerd"]
  D -- Bun --> BN["spacefn:bun loads .space/app.ts<br/>through Vite's ssr environment"]
```

- **`spacefn/platform`** is why `app/entry.ts` is the same file on both Platforms. It imports `platform` from `spacefn/platform`, and the plugin decides what that module is.
- **`spacefn/assets`** gives server code the tags for your `app/assets/` entries. In dev those point at Vite's source files with HMR. In a build they come from Vite's manifest, with hashed names and the chunks each entry imports.
- **On Bun in dev**, there is no separate server process. The plugin imports `.space/app.ts` through Vite's module runner and hands every request that Vite doesn't answer itself to the app's `fetch`. When a server file changes, it loads the app again on the next request, stops the old app's Jobs, and tells the browser to reload.
- **A build** builds the client first (so its manifest exists), then the server: `.space/server.ts` bundled into `dist/server/index.js` on Bun. On Cloudflare, Alchemy builds and uploads the Worker during `space deploy`.

## 3. The wiring: from `entry.ts` to a handler

`.space/` gives you a manifest. `app/entry.ts` says what runs with it:

```ts [app/entry.ts]
export default App.entry(manifest, {
	before: [Middleware.staticFiles()],
	onError: Middleware.errorPage,
});
```

`app(...)` does nothing by itself. It returns a description, a `SpaceApp`, that a Platform's generated entry picks up:

```mermaid
flowchart TB
  E["app/entry.ts<br/>App.entry(manifest, options)"] --> CFE[".space/entry.ts<br/>export default worker(entry)"]
  E --> BNE[".space/server.ts<br/>await serve(entry)"]
  CFE --> RT
  BNE --> RT
  RT["appServices(entry)<br/>your services Layers, each provided to the next"] --> MR["ManagedRuntime<br/>built once: connections opened, databases migrated"]
  MR --> H["webHandler<br/>httpLayer(manifest): routes, Pages, RPC, middleware,<br/>error pages, /up, as one Effect HttpRouter"]
  MR --> J["Jobs and schedule<br/>the same services, outside a request"]
```

`services` are Effect Layers, built in order: each can use the ones before it. Under them, `App.entry` puts three: the Platform, which `.space/manifest.ts` names as its `capabilities`, provides Kv, Bucket, Queue, Bus, RateLimitStore, Lock, Mail and how databases connect, backed on Bun by Redis, Postgres and object storage (memory, PGlite and a folder without them), or by Cloudflare bindings. The Resources provide what `config/` exports. Telemetry adds the tracer, logger and metrics exporter.

All of it is built once into a `ManagedRuntime`: once per Worker isolate on the first event, or once per Bun process at start. Every request, Job and scheduled task then runs on that one runtime, so a database pool or an HTTP client is shared, never made per request.

Why Layers instead of a container with string keys? Because what a route needs is in its type. `.space/` types what every file requires, so a missing Resource fails `tsc` instead of failing in production.

## 4. What happens when a request comes in

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant P as Platform
  participant M as Middleware
  participant R as Router
  participant H as Page or Endpoint
  B->>P: GET /products/42
  Note over P: Cloudflare serves files from<br/>app/public and the client build<br/>before the Worker runs
  P->>M: webHandler(request, client IP)
  Note over M: request span starts<br/>(trace headers from outside dropped)
  M->>M: canonical URL? else 308 redirect
  M->>M: maintenance, Locale
  M->>M: cross-site check (CSRF)
  M->>M: entry's before: Middleware.staticFiles() on Bun
  M->>M: app/routes/_middleware.ts
  M->>R: match path and method
  R->>H: folder _middleware.ts, then the route
  H->>H: access: signed in? → params → Check
  H-->>B: HTML or JSON
  Note over P: Cloudflare flushes telemetry<br/>with waitUntil after the response
```

Step by step:

1. **The Platform receives it.** On Cloudflare, Workers Assets answers static files before your Worker even starts. Everything else reaches the Worker's `fetch`. On Bun, `Bun.serve` (or `node:http`) calls the same handler.
2. **The handler prepares it.** The client's address comes from `cf-connecting-ip` on Cloudflare, or from `X-Forwarded-For` when you set `trustProxy`. Trace headers a visitor sent are dropped unless you set `trustTraceParent`, so nobody can push their requests out of your traces.
3. **The request span starts.** It is named after what answers it, such as `Page /products/:id` or `Endpoint POST /webhooks/stripe`, never after the raw URL, so Observe groups requests by route.
4. **Outer checks run.** A URL that isn't canonical (a trailing slash, say) gets a `308` to the one URL each route has. A `%00` in the URL is a `400`.
5. **Middleware runs, outermost first:** maintenance mode, the Locale, the cross-site check, the entry's `before`, then your root `_middleware.ts`.
6. **The router matches.** Static paths win over ones with params. Paths are case-sensitive, so a firewall rule in front and the App agree on what a path is.
7. **The route runs.** The `_middleware.ts` of each folder above it wraps it. Then its `access` runs: no signed-in user where one is needed is `401` (or a redirect to `/login` for a Page), params are decoded and loaded, and the Check's `false` is `403`.
8. **The answer goes back.** A Page renders HTML with its asset tags. An Endpoint encodes its result. Queries and Commands from the browser come in over one RPC route and run the same way.
9. **Anything that fails is answered.** A typed error becomes its status code. `onError` (`Middleware.errorPage` by default) renders HTML for browsers and JSON for the rest. A defect is logged with the request's trace and answered `500`, without its details in production.
10. **Telemetry is flushed.** On Cloudflare it's sent with `waitUntil`, after the response has gone, so it never slows the visitor down.

A WebSocket for a Channel follows the same path. Its route answers with an upgrade, and the Platform hands the socket over: to the Worker on Cloudflare, or to `Bun.serve` on Bun.

## 5. Jobs, Events and the schedule

The same runtime runs work that doesn't come from a request:

```mermaid
flowchart LR
  subgraph cf ["Cloudflare: one Worker"]
    Q1["queue()"] --> C1["consumeBatch"]
    S1["scheduled()"] --> T1["runScheduleOnce"]
    M1["email()"] --> I1["receiveMail"]
  end
  subgraph bun ["Bun: three processes"]
    W["web: Bun.serve"]
    JB["jobs: consumeQueues"]
    SC["schedule: runScheduler"]
    DB[("Redis<br/>Kv, Queue, Bus, RateLimitStore")]
    W --- DB
    JB --- DB
    SC --- DB
  end
```

On Cloudflare, the Worker exports `queue`, `scheduled` and, with Inboxes, `email` handlers beside `fetch`, and Cloudflare calls them. A failed queue batch is thrown back so Cloudflare retries it.

On Bun, `serve()` starts the web server and runs the Jobs and the schedule in two child processes, restarting them with backoff if they crash, so a stuck Job never blocks a request. Set `SPACE_ROLE` to `web`, `work`, `jobs` or `schedule` to run them apart instead, as a web server and a worker. They share Redis, which is how a Queue message sent by the web process reaches the jobs process, and how several servers run each scheduled task only once. On SIGTERM, everything gets `drainTimeout` to finish, and a Job that's cut off goes back on its queue.

In `space dev` on Bun, the Jobs and the schedule run inside the Vite process, beside the app.

## Where to read the source

| To see                        | Read                                 |
| ----------------------------- | ------------------------------------ |
| How folders become a plan     | `src/codegen/scan-app.ts`, `plan.ts` |
| What each generated file is   | `src/codegen/render-*.ts`            |
| The Vite plugin               | `src/infra/vite.ts`                  |
| How services are put together | `src/app-layer.ts`                   |
| Routing, middleware, errors   | `src/http/app.ts`, `middleware.ts`   |
| The Cloudflare Worker         | `src/cloudflare/worker.ts`           |
| The Bun server and processes  | `src/bun/app.ts`, `serve.ts`         |
