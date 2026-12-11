---
title: entry.ts
icon: file-type-ts
---

# app/entry.ts

`entry.ts` is the app itself: which services run, which Jobs and scheduled tasks it has, what wraps every request, and how a failure is answered. Every App has one, and it's yours to change.

Why is it in your project and not hidden in the framework? So you can see everything that runs. Besides the three pieces every App has (below), spacefn adds no service or middleware you didn't list here. And the same file runs on Cloudflare and Bun.

Here is the todo app's entry, once it sends mail and clears finished todos every night:

```ts [app/entry.ts]
import { App, Mail, Middleware, Schedule } from "spacefn";

import { CompleteTodo } from "#modules/todos/jobs.ts";
import * as Todos from "#modules/todos/todos.ts";
import { manifest } from "#space/manifest.ts";

export default App.entry(manifest, {
	// In order: each layer can use the ones before it.
	services: [
		// Sends mail for real, with RESEND_KEY and MAIL_FROM_ADDRESS; without it, mail is only logged in development.
		Mail.resend(),
	],
	// The Jobs this App runs.
	jobs: [CompleteTodo],
	// Every night at three, delete the finished todos.
	schedule: [Schedule.dailyAt("03:00").run(Todos.clearDone)],
	before: [Middleware.staticFiles()],
	onError: Middleware.errorPage,
});
```

`manifest` is what `space gen` found in `app/`, as a plain object: the App's name, its routes, middleware and the Resources from `config/`. `App.entry(manifest, options)` turns it into something the Platform runs.

## The services

`App.entry` puts three pieces under every App, before the services you list:

- **The Platform's services**: Kv, Bucket, Queue, Bus, RateLimitStore, HttpClient and database connections.
- **The Resources**: the env variables `config/` declares, read and checked at startup, and its databases, migrated as `Database.make` says.
- **Telemetry**: traces, logs and metrics over OTLP, once `OTEL_EXPORTER_OTLP_ENDPOINT` is set. Without it, nothing is exported.

`services` holds your own, such as a mail driver, and each can use all three. Write a service of your own in `lib/` or its feature's folder, and only list it here.

## The options

| Option       | What it holds                                                                                                               |
| ------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `services`   | Layers, in order: each can use the ones before it, and every page, route, Job and scheduled task uses them all              |
| `jobs`       | The Job classes this App runs                                                                                               |
| `listen`     | `ShopCreated.listen([listeners])`: what reacts to each Event                                                                |
| `schedule`   | `Schedule.dailyAt("03:00").run(effect)`: what runs when                                                                     |
| `before`     | Middleware around every request, outside `app/routes/_middleware.ts`                                                        |
| `routes`     | Effect `HttpRouter` layers beside the file routes, such as an `HttpApi`                                                     |
| `onError`    | What a failed request answers, from its `Cause`. Default `Middleware.errorPage`: an HTML page for browsers, JSON for others |
| `csrf`       | Options of the cross-site check every App runs (`cookie`, `origins`), or `false` to turn it off                             |
| `trustProxy` | How many reverse proxies are in front, so the client's address is read from `X-Forwarded-For`. Default 0                    |
| `requestLog` | Whether each request writes a log line. Default `true`                                                                      |
| `bun`        | Bun only: `port`, `hostname`, `idleTimeout`, `drainTimeout`                                                                 |
| `cloudflare` | Cloudflare only: more Worker `handlers`, such as `email`                                                                    |

Read more in [The entry](../../6-guides/1-entry.md), and about `jobs`, `listen` and `schedule` in [Jobs, Events and the schedule](../../6-guides/7-jobs.md).
