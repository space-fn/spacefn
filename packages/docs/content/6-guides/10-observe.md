---
icon: activity
---

# Observe

Observe is a dashboard of what your Apps do: their requests with a waterfall of each trace, exceptions grouped by cause, slow SQL and N+1 queries, Jobs, the schedule, logs linked to their traces, and metrics. It ships in spacefn and runs as an App of your own Stack, so the telemetry stays on your account.

Why? When a user says "the todo page is slow", Observe shows which request it was, which SQL ran, and how long each step took.

## Add it

Declare it in `infra/observe.ts`, list it in the Stack's `apps`, and list it in the `uses` of each App that should report to it:

```ts [infra/observe.ts]
import { Env } from "spacefn";
import { Observe } from "spacefn/observe";

export const Dashboard = Observe.make("observe", { token: Env.secret("OBSERVE_TOKEN") });
```

```ts [infra/app.ts]
import { Dashboard } from "./observe.ts";

export const Web = App.make("web", { uses: [Main, Todos, Dashboard] });

export default Stack.make("todo", { platform: Cloudflare, apps: [Web, Dashboard] });
```

On Bun, with no Stack, declare it in `config/observe.ts` instead. The App reports to it, and Observe is an App of its own: build it with `bun space build --app observe`, into `dist/observe/`, and deploy it as a second Laravel Cloud application from the same repository. Set `OBSERVE_TOKEN` on both, and `SPACE_OBSERVE_URL` on the App to Observe's URL. Observe keeps its Database in the Postgres at `DATABASE_URL_OBSERVE`, or in PGlite in the data folder without one. Laravel Cloud's own Logs and Metrics work without it.

An App that doesn't list it sends nothing to it. `telemetry(manifest)` in `app/entry.ts` does the sending; it still honours `OTEL_EXPORTER_OTLP_ENDPOINT`, so you can report to Observe and another OpenTelemetry backend at once.

`space dev` runs Observe beside your Apps, at `http://localhost:4318/`, or on the port after the one you give `--port`. It keeps every trace there, in a SQLite file in `.space/`, and opens without a token while `OBSERVE_TOKEN` isn't set. Its Mail screen shows the mail an App without a Mail driver sent, in dev only, and each mail's log line says where: `Mail to ada@example.com: Reset your password (preview at http://localhost:4318/mail)`.

## How it works

Each App that uses Observe sends it OpenTelemetry over HTTP every few seconds, with `OBSERVE_TOKEN`. Pages send their browser errors to their own App, which passes them on. Observe keeps two kinds of data: counts it owns (exception groups and hourly rollups) in its own Database, and the raw spans, logs and metrics in a Telemetry store. The dashboard reads both.

```mermaid
flowchart LR
  browser["Browser"] -->|errors| app["Your App<br/>telemetry(manifest)"]
  app -->|"OTLP: /v1/traces, /v1/logs, /v1/metrics"| observe["Observe App"]
  observe -->|"exception groups, hourly rollups"| db[("Observe's Database")]
  observe -->|"sampled spans, logs, metrics"| store[("Telemetry store")]
  db --> dashboard["Dashboard"]
  store --> dashboard
```

A batch is counted before it is sampled, so the Overview's totals and the exception groups see every request, even with `sample: 0.1`:

```mermaid
sequenceDiagram
  participant App
  participant Observe
  participant DB as Observe's Database
  participant Store as Telemetry store
  App->>Observe: a batch of spans, logs or metrics
  Observe->>Observe: group exceptions, roll spans up by the hour
  Observe->>DB: add the counts, once per batch however often it's sent
  Observe->>Observe: sample traces, and the logs outside them
  Observe->>Store: write what's kept
  Observe-->>App: 200, even when the store is down
```

Every hour Observe drops raw rows older than `retain.raw` and rollups older than `retain.rollups` (see [Options](#options)).

## Who may open it

Give it a token, and `access` too if signed-in users should open it:

- `token: Env.secret("OBSERVE_TOKEN")`: the Apps send it with their telemetry, and without `access` the dashboard asks for it. Make one with `openssl rand -hex 24`. Outside `space dev` the token is required: without `OBSERVE_TOKEN` set, Observe stops at boot with `ENV_INVALID`.
- `access: Role.has("admin")`: with [Auth](8-auth.md), signed-in users the Check allows, as on a Query or Command; `"authenticated"` lets in any signed-in user. Observe then runs your Auth: write `app/observe/entry.ts` as you write `app/entry.ts`, and list in Observe's `uses` the Resources your Auth reads. Give `token` too, so the Apps can report.

With a token, the Overview has a Sign out button. It clears the cookie in that browser; the cookie lasts 30 days otherwise, and a new `OBSERVE_TOKEN` ends every sign-in at once.

## What it records

Spans and metrics are named after what they are: `Page /todos/:id`, `Endpoint POST /webhooks/stripe`, `Query FindTodo`, `Command AddTodo`, `Job CompleteTodo`, `Schedule clear-done`, `Mail DueMail`, and `SQL main` for each statement on the `main` database. A scheduled task is named `schedule <cron>` unless you name it: `Schedule.dailyAt("03:00").run(Todos.clearDone, { name: "clear-done" })`. Each carries the App, the Platform and the signed-in `user.id`. Every concept span also records a duration histogram of the same name, for the Metrics screen. Add spans of your own with `Effect.withSpan`.

A request span holds the request's URL with the values of query parameters that carry secrets left out: `token`, `code`, `state`, `signature`, `password`, `secret`, `key`, `api_key`, `access_token`, `refresh_token`, `id_token`, `client_secret`, and the signatures of signed cloud URLs. Other values are stored as sent, so keep secrets and personal data out of query strings, or add the names of yours in the entry's `services`:

```ts [app/entry.ts]
import { Layer } from "effect";
import { UrlParams } from "effect/http";

app(manifest, {
	services: [Layer.succeed(UrlParams.CurrentRedactedNames, ["invite", /_key$/])],
});
```

About the people who use the App, a request span holds the signed-in `user.id`, the address the request came from (`client.address`) and the browser's user agent. It holds no request or response header and no body. An `SQL` span holds the statement with its placeholders, never the values. A `Mail` span holds the Mailable's name and how many recipients there were; the addresses, subject and HTML are on it only under `space dev`, for the previews. `Mail.log` writes the recipients and subject to the log, so with Telemetry they reach Observe's Logs: use it in production only if that is what you want. What your own code logs or puts on a span is stored as written.

Each request starts a trace of its own. A `traceparent` or B3 header on the request is dropped, since any visitor can send one. For an App only your own services can reach, set `trustTraceParent: true` in the entry and a request joins its caller's trace.

A deployed App writes each log as one line of JSON (Effect's `Logger.consoleJson`), so whatever collects its output reads whole lines; `space dev` keeps Effect's readable format. A `Logger.layer` in the entry's `services` takes its place. Each request writes one line, `Sent HTTP response`, with its method, path and status, and with Telemetry that line reaches Observe's Logs like any other. `requestLog: false` in the entry leaves it out.

Exceptions are grouped by type, message (with ids and numbers taken out) and the first frame of your own code. Resolve a group when it is fixed, or ignore it; a resolved group that happens again opens again. Errors in the browser are reported too, from Pages of an App that uses Observe, to its `/__space/client-errors` Endpoint. Anyone can post to that Endpoint, so Observe opens at most 30 new groups of browser errors an hour for one App, and drops a browser group not seen for `retain.raw`.

## Options

```ts [infra/observe.ts]
export const Dashboard = Observe.make("observe", {
	token: Env.secret("OBSERVE_TOKEN"),
	sample: 0.1, // keep one trace in ten; errors and slow traces are always kept
	slow: "2 seconds", // a trace this slow is kept, and counts as slow (default 1 second)
	retain: { raw: "14 days", rollups: "180 days" }, // default 30 days and 1 year
});
```

`sample` thins logs too. A log in a trace is kept when its trace is, a log outside any trace is kept at the same share, and warnings and errors are always kept.

Raw spans, logs and metrics are kept for `retain.raw`. Hourly rollups of requests and concepts (counts, errors, percentiles) are kept for `retain.rollups`, so the Overview shows trends for longer than the raw data lasts. On Cloudflare's Basin store `retain.raw` is not applied yet: raw rows stay until you remove them from its R2 bucket.

Observe answers an App's batch with success even when it cannot store it, so an App stays fast while the store is down. That batch is gone: Observe logs `Observe could not store a batch` and adds one to its own `observe.batches.dropped` counter. Rollups are added before the raw rows are written, so a batch whose write times out and is sent again is counted twice in the Overview's totals for that hour.

## Where telemetry is stored

Exception groups live in Observe's own Database. Spans, logs and metrics go to a Telemetry store that depends on the Platform:

| Platform    | Telemetry store                                              |
| ----------- | ------------------------------------------------------------ |
| `space dev` | SQLite, in `.space/`, every trace kept                       |
| Cloudflare  | Basin: Pipelines into Iceberg tables on R2, read with R2 SQL |
| Bun         | Observe's own Database: Postgres, or PGlite without one      |

```mermaid
flowchart TD
  start{"space dev?"} -->|yes| sqlite["SQLite in .space/"]
  start -->|no| ch{"store: ClickHouse?"}
  ch -->|yes| clickhouse["ClickHouse"]
  ch -->|no| cf{"On Cloudflare?"}
  cf -->|yes| basin["Basin: Pipelines → Iceberg on R2,<br/>read with R2 SQL"]
  cf -->|no| own["Observe's own Database: Postgres"]
```

Observe's own Database suits a small App. For more telemetry than it keeps up with, give Observe a ClickHouse `store`: with no URL, the deploy runs a ClickHouse container on a network only Observe reaches; with a URL, given as a secret, it is a server of your own:

```ts [infra/observe.ts]
import { Env } from "spacefn";
import { ClickHouse, Observe } from "spacefn/observe";

export const Telemetry = ClickHouse.make("telemetry"); // a container
export const Telemetry = ClickHouse.make("telemetry", { url: Env.secret("CLICKHOUSE_URL") }); // your own
export const Dashboard = Observe.make("observe", { token: Env.secret("OBSERVE_TOKEN"), store: Telemetry });
```

ClickHouse wants a few gigabytes of memory. The URL is `http://user:password@host:8123/database`. Observe creates its tables, and their TTL drops old rows.

On Cloudflare, `space deploy` sets Basin up for you: an R2 bucket with its Data Catalog, a Stream, Sink and Pipeline for each of `spans`, `logs` and `metrics` in the `observe` namespace, and two account tokens, one the Sinks write with and one Observe reads with through R2 SQL. Observe writes through the Pipeline bindings `OBSERVE_SPANS`, `OBSERVE_LOGS` and `OBSERVE_METRICS`. A Sink writes its rows out every five minutes, so the Requests, Logs and Metrics screens run up to five minutes behind; the Overview and Exceptions screens read Observe's own D1 Database and are current. The bucket is kept on retained stages, like any Database. On other stages `space destroy` empties it and removes it. With an API token, as in CI, that works at once. Signed in through the browser, destroy can't abort the uploads the Sinks left open, so it stops at the bucket; R2 aborts them within a day, and then `space destroy` finishes. The deploy's Cloudflare login needs to be allowed to create Pipelines, R2 Data Catalogs and account API tokens.
