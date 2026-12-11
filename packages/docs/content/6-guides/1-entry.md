---
icon: door-enter
---

# The entry

`app/entry.ts` says what runs beside your routes and pages: the services they use, the background work, what wraps every request, and how failures are answered.

Why a file, and not settings hidden in spacefn? So you can read what your app runs, and change it. spacefn provides the pieces and never adds one you didn't list. The same file runs on every Platform.

A new app's entry is short:

```ts [app/entry.ts]
import { App, Middleware } from "spacefn";

import { manifest } from "#space/manifest.ts";

export default App.entry(manifest, {
	before: [Middleware.staticFiles()],
	routes: [],
	onError: Middleware.errorPage,
});
```

`manifest` is your folders as data, generated from `app/` into [`.space/`](../4-folders/7-space.md): the routes and pages, the `_middleware.ts` files, and the Resources `config/` exports. It's a plain object, so the entry can filter it or add to it before passing it on.

As the todo app grows, its entry adds real mail, a Job and a nightly cleanup:

```ts [app/entry.ts]
import { App, Mail, Middleware, Schedule } from "spacefn";

import { CompleteTodo } from "#modules/todos/jobs.ts";
import * as Todos from "#modules/todos/todos.ts";
import { manifest } from "#space/manifest.ts";

export default App.entry(manifest, {
	services: [
		Mail.resend(),
	],
	jobs: [CompleteTodo],
	schedule: [Schedule.dailyAt("03:00").run(Todos.clearDone)],
	before: [Middleware.staticFiles()],
	onError: Middleware.errorPage,
});
```

The rest of this page goes through each option.

## `services`

The app's own services, in order. Each layer can use the ones listed before it, and routes, pages, Jobs and scheduled tasks can use them all.

`App.entry` puts three pieces under them, so you never list these:

| Piece         | What it gives                                                                                                                                                                                 |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The Platform  | The Platform's `Kv`, `Bucket`, `Queue`, `Bus`, `RateLimitStore`, an `HttpClient`, and how databases connect. On Cloudflare also the Worker's vars and secrets as config, and `CloudflareEnv`. |
| The Resources | Every Resource the App uses: env variables from `config/env.ts`, read and checked when the app starts; databases from `config/db.ts`, migrated as `Database.make` says; queues.               |
| Telemetry     | Traces, logs and metrics to [Observe](10-observe.md) when the App uses it, and over OTLP once `OTEL_EXPORTER_OTLP_ENDPOINT` is set. Without either, nothing is exported.                      |

Your own services can use everything above, as `Mail.resend()` does above. See [Your own services](6-services.md#your-own-services).

The Platform comes from `.space/manifest.ts`, which imports it from `spacefn/platform`: the same import on every Platform. The spacefn Vite plugin points it at `spacefn/internal/bun`, or `spacefn/internal/cloudflare` for a Cloudflare app.

## `jobs`, `listen` and `schedule`

- **`jobs`**: the Job classes this App runs. The App consumes their queues. In a Cloudflare Stack, each Job's queue must be in its `uses`, and other Apps can still dispatch them.
- **`listen`**: `ShopCreated.listen([listeners])` for each Event the App reacts to.
- **`schedule`**: what runs when, such as `Schedule.dailyAt("03:00").run(Todos.clearDone)`. Times are in UTC.

See [Jobs, Events and the schedule](7-jobs.md).

## `before`

Middleware around every request, outside `app/routes/_middleware.ts`. `Middleware.staticFiles()` serves `app/public/` and the client build on Bun. On Cloudflare those are served before the Worker runs, so it lets every request through.

## `routes`

Effect `HttpRouter` layers beside the file routes, for what a file per URL doesn't fit, such as an `HttpApi` with its OpenAPI document:

```ts [app/entry.ts]
import { Effect } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";

export default App.entry(manifest, {
	routes: [HttpRouter.add("GET", "/version", Effect.succeed(HttpServerResponse.text("1.4.0")))],
});
```

They get the same services, `before` and `app/routes/_middleware.ts` as file routes.

## `onError`

What a failed request answers with, given its `Cause`. `Middleware.errorPage`, the default, answers the HTTP errors (`NotFound`, `Unauthorized`, ...) with their status: an HTML page for a browser navigation, JSON otherwise. Anything else is logged and answered with an opaque `500`, so no detail of the failure reaches the visitor. A URL nothing serves arrives as `NotFound`. The HTML page is plain, with a link back to `/`; for one in the App's own look, answer `NotFound` yourself.

To answer one error your own way, match it and hand the rest to `Middleware.errorPage`:

```ts [app/entry.ts]
import { Cause, Effect, Option } from "effect";
import { HttpServerResponse } from "effect/http";
import { App, Middleware } from "spacefn";
import { NotFound } from "spacefn/errors";

export default App.entry(manifest, {
	onError: (cause) =>
		Option.match(Cause.findErrorOption(cause), {
			onSome: (error) =>
				error instanceof NotFound
					? Effect.succeed(HttpServerResponse.text("Nothing here", { status: 404 }))
					: Middleware.errorPage(cause),
			onNone: () => Middleware.errorPage(cause),
		}),
});
```

## Requests

| Option             | Default | What it does                                                                                                                                   |
| ------------------ | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `csrf`             | on      | The cross-site check on every request that changes something. Takes `{ origins, cookie }`; `false` turns it off. See [CSRF](2-routes.md#csrf). |
| `trustProxy`       | `0`     | How many reverse proxies you run in front, so the visitor's address is read from `X-Forwarded-For`.                                            |
| `trustTraceParent` | `false` | Whether a request's `traceparent` header continues the caller's trace.                                                                         |
| `requestLog`       | `true`  | Whether each request writes a `Sent HTTP response` log line.                                                                                   |

Set `trustProxy` to the number of proxies you control, such as `1` behind a reverse proxy on a [server of your own](../5-deployment/1-laravel-cloud.md#other-hosts), and no higher: a visitor could then pick their own address and get around the rate limits. Leave it unset on Cloudflare.

Another site may post to the app only when `csrf` lists its origin:

```ts [app/entry.ts]
export default App.entry(manifest, {
	csrf: { origins: ["https://admin.example.com"] },
	trustProxy: 1,
});
```

Turn `trustTraceParent` on only for an App that nothing but your own services can reach: any visitor can send the header.

## Platform options

`node` and `cloudflare` hold what only one Platform reads, so the file stays the same on all of them:

```ts [app/entry.ts]
export default App.entry(manifest, {
	bun: { port: 8080, hostname: "127.0.0.1", idleTimeout: "2 minutes", drainTimeout: "20 seconds" },
	cloudflare: {
		handlers: {
			email: async (message, env, ctx) => {
				/* ... */
			},
		},
	},
});
```

| Option                | Default             | What it does                                                                                                    |
| --------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------- |
| `node.port`           | `PORT`, else `3000` | Where the server listens                                                                                        |
| `node.hostname`       | `HOST`, else all    | The address it listens on                                                                                       |
| `node.idleTimeout`    | `"60 seconds"`      | How long a connection may idle; above live pages' 15-second keepalive                                           |
| `node.drainTimeout`   | `"10 seconds"`      | How long requests, the Job in hand and scheduled tasks get to finish on `SIGTERM`                               |
| `cloudflare.handlers` | none                | More Worker handlers, such as `email` or `tail`, beside the `fetch`, `queue` and `scheduled` that spacefn makes |

Keep `drainTimeout` below what the host waits before it kills the process: 30 seconds in the Bun Platform's Stack.
