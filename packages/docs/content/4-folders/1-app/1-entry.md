---
title: entry.ts
icon: file-type-ts
---

# app/entry.ts

`entry.ts` is the app itself: which services run, which Jobs and scheduled tasks it has, what wraps every request, and how a failure is answered. Every App has one, and it's yours to change.

Why is it in your project and not hidden in the framework? So you can see everything that runs. spacefn never adds a service or a middleware you didn't list here. And the same file runs on Cloudflare, Node and AWS.

Here is the todo app's entry, once it sends mail and clears finished todos every night:

```ts [app/entry.ts]
import { app, errorPage, MailDriver, resources, Schedule, staticFiles, telemetry } from "spacefn";
import { platform } from "spacefn/platform";

import { ResendKey } from "#infra/env.ts";
import { CompleteTodo } from "#modules/todos/jobs.ts";
import * as Todos from "#modules/todos/todos.ts";
import { manifest } from "#space/manifest.ts";

export default app(manifest, {
	// In order: each layer can use the ones before it.
	services: [
		platform(manifest),
		resources(manifest),
		telemetry(manifest),
		// Sends mail for real; without it, mail is only logged in development.
		MailDriver.resend({ apiKey: ResendKey, from: "Todos <hello@example.com>" }),
	],
	// The Jobs this App runs. Their queue is in the App's uses.
	jobs: [CompleteTodo],
	// Every night at three, delete the finished todos.
	schedule: [Schedule.dailyAt("03:00").run(Todos.clearDone)],
	before: [staticFiles()],
	onError: errorPage,
});
```

`manifest` is what `space gen` found in `app/`, as a plain object: the App's name, its routes, middleware and the Resources it uses. `app(manifest, options)` turns it into something the Platform runs.

## The services

The first three are in every new app:

- **`platform(manifest)`** gives this Platform's Kv, Blob, Queue, Bus, RateLimiter, HttpClient and database connections.
- **`resources(manifest)`** reads the env variables and opens the databases the App's `uses` lists, migrating them as `Database.make` says.
- **`telemetry(manifest)`** exports traces, logs and metrics over OTLP, once `OTEL_EXPORTER_OTLP_ENDPOINT` is set.

After them come your own, such as a mail driver. Write a service of your own in `lib/` or its feature's folder, and only list it here.

> [!TIP] Leave a piece out and it's gone
> Without `telemetry(...)` nothing is exported. Without `resources(manifest)` no env variable is read and no database connects.

## The options

| Option       | What it holds                                                                                                    |
| ------------ | ---------------------------------------------------------------------------------------------------------------- |
| `services`   | Layers, in order: each can use the ones before it, and every page, route, Job and scheduled task uses them all   |
| `jobs`       | The Job classes this App runs; their queues must be in its `uses`                                                |
| `listen`     | `ShopCreated.listen([listeners])`: what reacts to each Event                                                     |
| `schedule`   | `Schedule.dailyAt("03:00").run(effect)`: what runs when                                                          |
| `before`     | Middleware around every request, outside `app/routes/_middleware.ts`                                             |
| `routes`     | Effect `HttpRouter` layers beside the file routes, such as an `HttpApi`                                          |
| `onError`    | What a failed request answers, from its `Cause`. Default `errorPage`: an HTML page for browsers, JSON for others |
| `csrf`       | Options of the cross-site check every App runs (`cookie`, `origins`), or `false` to turn it off                  |
| `trustProxy` | How many reverse proxies are in front, so the client's address is read from `X-Forwarded-For`. Default 0         |
| `requestLog` | Whether each request writes a log line. Default `true`                                                           |
| `node`       | Node only: `port`, `hostname`, `idleTimeout`, `drainTimeout`                                                     |
| `cloudflare` | Cloudflare only: more Worker `handlers`, such as `email`                                                         |

Read more in [The entry](../../6-guides/1-entry.md), and about `jobs`, `listen` and `schedule` in [Jobs, Events and the schedule](../../6-guides/7-jobs.md).
