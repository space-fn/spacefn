# Feature completeness audit (spacefn 0.12.0)

Can you build a real app on spacefn today? How deep is each feature? What do Laravel and Rails have that spacefn lacks, and what can only spacefn do?

Method: I read `packages/spacefn/src` (426 files), the docs in `packages/docs/content`, the tests in `packages/spacefn/test`, and every app in `examples/`. I ran the tests for `examples/mini-saas` (20 passing) and `examples/starter-bun` (4 passing). I did not deploy anything. AWS claims come from code and docs only.

## Verdict

**Yes, for a small or mid-sized SaaS. The platform layer is ready. The ORM and the messaging layer aren't yet.**

These parts are complete. Each has docs, tests and a working example:

- auth (sessions, tokens, TOTP, OAuth)
- typed SQL and migrations
- jobs, events and cron
- testing
- deploy to three Platforms
- observability

`examples/mini-saas` builds a real three-App product on it, and [FINDINGS.md](../../examples/mini-saas/FINDINGS.md) records the bugs found along the way, all fixed.

Two areas fall well short of Laravel and Rails:

- **The ORM.** There is no many-to-many, no polymorphic relations, no scopes, no soft deletes, no model hooks and no pagination. Real apps write raw `.sql` around these gaps.
- **Messaging.** There is one real mail driver (Resend), no attachments and no notifications system.

These two gaps hurt more than every other gap combined. Most other gaps are a few days of work each.

## Feature table

Ratings:

- **Complete**: works end to end, with docs, tests and an example.
- **Partial**: useful, but missing pieces a real app will hit.
- **Checklist**: present, but too thin to lean on.

| Feature                  | Rating    | What works end to end                                                                                                                                                                                                                                                                                                                          | Missing / sharp edges                                                                                                                                                                                                                               | Evidence                                                                        |
| ------------------------ | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Auth (sign-in, sessions) | Complete  | `space make:auth` generates sign-up/in/out, password reset and email verification. `Auth.session` keeps sessions in the database with hashed tokens and idle and absolute expiry. CSRF is on by default. Also: TOTP with recovery codes, OAuth (Google, GitHub, Facebook, or a custom provider), `SignedToken`, and API tokens with abilities. | PBKDF2 is capped at 100k iterations, because that is the most Workers accept. OWASP asks for 600k; the docs say so. No passkeys/WebAuthn. No magic-link helper (`SignedToken` can build one).                                                       | `src/auth/*`, `src/auth/password.ts:8`, `content/6-guides/8-auth.md`, mini-saas |
| Authorization            | Partial   | Every Command and Query must declare `access`: `"anyone"`, `"authenticated"`, a policy function, or `{authenticated: policy}`. Leaving it out is a type error. `Auth.can(ability)` checks a token's abilities.                                                                                                                                 | No roles or permissions model. No Gate/Policy classes per Model. No `@can`-style helpers in views. Each app writes its own policies.                                                                                                                | `src/http/access.ts`, 8-auth.md                                                 |
| ORM (Model)              | Partial   | `Model.Class` with typed columns. Queries: `query`/`where`/`orderBy`/`limit`/`offset`/`with`/`first(OrFail)`/`get`/`count`. Writes: `create`/`update`/`delete`. Relations: `hasMany`/`hasOne`/`belongsTo`. Translated columns. Factories with states.                                                                                          | No many-to-many or polymorphic relations. No scopes, soft deletes, model events/observers, `upsert`, `sum`/`avg`/`max`, `chunk`/cursor, or `paginate` (the Kit has a pagination _UI_ only). No dirty tracking or casts beyond Schema.               | `src/db/model/query.ts`, `relation.ts`, 5-database.md                           |
| Typed SQL files          | Complete  | `database/<db>/queries/*.sql`, typed by spacefn's own SQL parser against the migrations. Supports `-- :one`, `@param`/`@column` and optional `case/when` filters. The VS Code extension shows errors live.                                                                                                                                     | Joins over many tables must be written by hand. That works, but it is the escape hatch for the ORM gaps above.                                                                                                                                      | `src/sql/*`, `packages/vscode-spacefn`, 5-database.md                           |
| Migrations               | Complete  | Migrations are written with a TS schema builder that covers every dialect. A ledger in `space_migrations` stores a checksum per migration. Also: `--pretend`, `migrate:status`, `migrate:fresh`, `db:seed`. Drift between a Model and the migrations is a type error. Per-tenant databases (`open: "manual"`).                                 | Forward only: no `down` and no rollback, so a bad deploy is fixed with a new migration. **`Db.transaction` fails with `DB_TRANSACTION` on D1**, which is Cloudflare's default database.                                                             | `src/db/migrate.ts`, `src/db/database.ts:260`, 1-database.md, mini-shopify      |
| Validation               | Complete  | Effect Schema everywhere: route params, query, body, multipart (with limits), Command payloads, console args and env. Failures come back as field errors (422).                                                                                                                                                                                | No built-in rules that need the database, such as `unique:users,email`. You write those checks in the handler.                                                                                                                                      | `src/ui/form.ts`, 2-routes.md, 3-pages.md                                       |
| Jobs / queues            | Partial   | `Job.Class` takes `tries`, `backoff`, `timeout` and `delay`; a delay past the platform limit is sent again. Model payloads go by `Model.ref`. Dispatch waits for the transaction to commit. Runs on CF Queues, SQS, or a Node table. `testApp` lets tests assert what was dispatched.                                                          | No unique jobs, batches, chains or job middleware. On Node a queue runs one job at a time. `jobs:failed`/`jobs:retry` work on Node only; on CF and AWS failed jobs show only in Observe. Delivery is at least once, so handlers must be idempotent. | `src/jobs/job.ts`, `failed.ts`, 7-jobs.md, services-cloudflare                  |
| Events / listeners       | Complete  | `Event.Class` plus `Listen.to(Event, [...])` in `entry.ts`. A listener runs inline or as a Job.                                                                                                                                                                                                                                                | No event discovery, which is a deliberate choice: you wire each listener explicitly.                                                                                                                                                                | `src/jobs/event.ts`, 7-jobs.md                                                  |
| Cron / schedule          | Complete  | `schedule` in `entry.ts` takes cron strings plus helpers and a timezone. It runs on CF Cron Triggers, EventBridge, or a Node schedule process. On Node two runs never overlap in the same minute.                                                                                                                                              | No overlap prevention on AWS. No `runInBackground` or `onOneServer` options, since one runner fires each schedule.                                                                                                                                  | `src/jobs/schedule.ts`, 7-jobs.md                                               |
| Workflows                | Checklist | `app/workflows/` binds Cloudflare Workflows.                                                                                                                                                                                                                                                                                                   | Cloudflare only. No helpers on top of Cloudflare's own API.                                                                                                                                                                                         | 4-folders/1-app/8-workflows.md                                                  |
| Mail                     | Partial   | `Mailable.Class` renders an Effect UI view. Drivers: `log`, `memory` and `resend`. Observe previews mail in dev. Tests can assert `mail.sent`. Header-injection guard.                                                                                                                                                                         | **Only one real driver (Resend).** No SMTP, SES, Postmark or Cloudflare Email, though `docs/v0.12/laravel-matrix.md` lists SES and CF Email. No attachments, no queued `Mail.later`, no Markdown mail.                                              | `src/services/mail.ts:311`, 6-services.md                                       |
| Notifications            | Missing   | None.                                                                                                                                                                                                                                                                                                                                          | No multi-channel notifications (mail, database, SMS, Slack, push) and no notifications table.                                                                                                                                                       | none                                                                            |
| Storage                  | Partial   | `Bucket` maps to R2, S3 or a local folder. `Blob` downloads are safe by default. `multipart` handles uploads with limits.                                                                                                                                                                                                                      | No signed or presigned URLs, no streaming uploads (the body is buffered, per `docs/audit` V3/H5), no image transforms, no attachments model like ActiveStorage. The Kit Dropzone can't send Files over RPC (mini-saas FINDINGS).                    | `src/services/bucket.ts`, `blob.ts`, `src/http/multipart.ts`                    |
| Cache                    | Complete  | `Cache.key(...)` with `remember` and `forget`. Stampede protection. `Cache.persistence` backs it with KV, DynamoDB or the state database.                                                                                                                                                                                                      | No tags. No atomic locks (see the Locks row).                                                                                                                                                                                                       | `src/services/cache.ts`, 6-services.md                                          |
| KV                       | Complete  | `Kv` is available on every App: CF KV, DynamoDB or the state database.                                                                                                                                                                                                                                                                         | Eventually consistent on CF, as the platform is.                                                                                                                                                                                                    | `src/services/kv.ts`                                                            |
| Rate limiting            | Partial   | `RateLimiter` with a fixed window, backed by a Durable Object on CF.                                                                                                                                                                                                                                                                           | Fixed window only: no sliding window or token bucket. No route-level throttle middleware; you call it in handlers.                                                                                                                                  | `src/services/rate-limiter.ts`                                                  |
| Locks / mutex            | Missing   | Only the internal overlap guard for cron on Node.                                                                                                                                                                                                                                                                                              | No `Cache.lock` or `Lock.make` for app code.                                                                                                                                                                                                        | none                                                                            |
| Realtime                 | Partial   | Live Queries re-run when their `refreshOn` Events fire over the `Bus`. `Datastar.watch` streams over SSE. Durable Objects are available on CF.                                                                                                                                                                                                 | No client channels, presence or WebSocket broadcasting like Reverb or ActionCable. **AWS has no Bus at all.** A Lambda ends the stream before it times out.                                                                                         | `src/services/bus.ts`, 4-infrastructure.md, 3-pages.md                          |
| i18n                     | Partial   | `Lang` with translation files, `space lang:add`/`lang:set`, and translated Model columns.                                                                                                                                                                                                                                                      | No locale prefix in URLs. The Kit renders in English outside a Page. `Lang.switch` works only in the browser. Overrides can race.                                                                                                                   | 13-i18n.md, mini-saas FINDINGS                                                  |
| Feature flags            | Complete  | `Feature.make`, `activate`, `remember: false`, `space feature:*`.                                                                                                                                                                                                                                                                              | No percentage rollout UI.                                                                                                                                                                                                                           | `src/services/feature.ts`                                                       |
| Encryption               | Complete  | `Crypt` uses AES-256-GCM. Encrypted fields take a context. Keys rotate with `space key:generate --rotate`.                                                                                                                                                                                                                                     | none found                                                                                                                                                                                                                                          | `src/services/crypt.ts`                                                         |
| HTTP client              | Complete  | `Http.client` with a breaker, retries and a timeout. `Http.fake` for tests.                                                                                                                                                                                                                                                                    | none found                                                                                                                                                                                                                                          | `src/services/http.ts`                                                          |
| Testing                  | Complete  | `testApp(App)` runs the App on the memory platform. Helpers: `fetch`/`post`/`rpc`, `actingAs`, `run`, `mail.sent`, `jobs.dispatched`, `events.dispatched`. Tests use pglite for Postgres and the spacefn suite itself has 69 test entries.                                                                                                     | No browser testing like Dusk or system tests; you bring Playwright. No time-travel helper.                                                                                                                                                          | `src/testing/*`, 9-testing.md                                                   |
| CLI / generators         | Complete  | `space` commands: `new`, `dev`, `build`, `deploy`, `destroy`, `check`, `gen`, `route:list`, `docs`, `upgrade` (+`:code`), `jobs:*`, `feature:*`, `key:generate`. Generators: `make:module`/`model`/`migration`/`job`/`event`/`mail`/`page`/`console`/`auth`/`theme`. Your own `console/` commands take Schema args.                            | No REPL (`tinker`/`rails console`). No resource/CRUD scaffold. No `make:policy`, `make:test` or `make:notification`.                                                                                                                                | `src/infra/make/*`, 7-reference/2-cli.md, 10-console.md                         |
| Deploy                   | Complete  | One `infra/app.ts` deploys to Cloudflare, Node/Bun in Docker, or AWS Lambda. Resources come from `uses`. A missing env var is caught before deploy. Data is retained in prod. CI gets a stage per PR.                                                                                                                                          | Alchemy 2.0 is still beta. On AWS a few parts were never run against a real deploy (`docs/audit` J3, F15). No maintenance mode. No zero-downtime migration story beyond forward-only.                                                               | 5-deployment/_, `src/infra/*`, services-_ examples                              |
| Observability            | Complete  | Observe is a self-hosted dashboard App. It shows traces, exceptions, slow SQL and N+1 queries, jobs, logs, metrics and mail previews. Everything is OTel, so any OTLP backend works. Access is by token or an Auth policy.                                                                                                                     | Needs ClickHouse (Node) or Basin. No built-in alerting.                                                                                                                                                                                             | `src/observe/*`, 10-observe.md, mini-saas                                       |
| Admin / console          | Checklist | `console/` commands. Observe works as an ops console. mini-saas builds an admin App by hand.                                                                                                                                                                                                                                                   | No generated admin like Filament, Nova or ActiveAdmin. No CRUD scaffold.                                                                                                                                                                            | 10-console.md, mini-saas                                                        |
| UI / frontend            | Complete  | Effect UI with SSR and hydration. Typed `AppRoute` hrefs. Kit components and themes. Datastar pages as an alternative. A VS Code extension.                                                                                                                                                                                                    | Two view systems (Effect UI and Datastar) split the docs and the examples.                                                                                                                                                                          | 3-pages.md, 11-kit.md, 12-editor.md                                             |
| Errors / 404             | Partial   | `onError` in the entry. Typed errors throughout. 405 and 404 per route.                                                                                                                                                                                                                                                                        | No app-wide 404 page route (mini-saas FINDINGS).                                                                                                                                                                                                    | mini-saas FINDINGS                                                              |

## Gaps against Laravel and Rails, ranked

The ranking is by how often a typical SaaS app would miss each one in its first months.

1. **ORM depth.**
   - Missing: many-to-many with pivot tables, polymorphic relations, scopes, soft deletes, model hooks and observers, `upsert`, aggregates, `paginate`, and `chunk`/cursor.
   - Almost every app needs pagination and many-to-many (tags, team members, roles). Today you write `.sql` by hand. That is typed and safe, but slower to write than Eloquent or ActiveRecord.
2. **Mail drivers and notifications.**
   - Mail has only Resend. There is no SMTP (so no self-hosting and no Mailpit), no SES and no Postmark.
   - Mail has no attachments, so invoices and exports can't be sent.
   - There are no multi-channel notifications.
   - Both Laravel and Rails treat these as basics.
3. **Roles and permissions.**
   - The access declaration is better than Laravel's opt-in `authorize()`, because forgetting it is a type error.
   - But there are no roles, no Policy per Model and no view helpers. Every app builds RBAC from scratch.
4. **Storage features.** Missing: signed or presigned URLs, streaming uploads, image variants, and an attachments model like ActiveStorage or Laravel Media Library. A private file today is served through a handler.
5. **Jobs: uniqueness, batches, chains, middleware.**
   - Also: concurrency above one on Node, and a failed-jobs CLI on Cloudflare and AWS.
   - Imports, exports and billing runs all need unique jobs and batches.
6. **D1 transactions.**
   - `Db.transaction` fails on Cloudflare's default database. Rails and Laravel developers expect multi-step writes to be atomic.
   - Batches work around some cases, but a read-then-write cannot be atomic on D1.
7. **Realtime broadcasting.** Missing: client channels, presence and private channels, with an auth story. Live Queries cover "refresh this list". They don't cover chat, cursors or typing indicators. AWS has no realtime at all.
8. **Admin and CRUD scaffolding.**
   - `rails g scaffold` and Filament/Nova/ActiveAdmin turn a Model into a working admin UI in minutes.
   - spacefn has generators for the pieces but none for a whole resource.
9. **REPL.** `tinker` and `rails console` are used every day for support and debugging. Here the nearest thing is a `console/` command.
10. **Smaller items, each cheap to add:**
    - locks (`Cache.lock`)
    - maintenance mode
    - route-level throttle middleware
    - sliding-window rate limits
    - cache tags
    - app-wide 404
    - down migrations
    - a locale prefix in URLs
    - full-text search (Scout)
    - payments (Cashier)
    - browser tests (Dusk or system tests)
    - API resources/serializers: Schema covers most of this

Not a gap: validation, CSRF, factories, seeding, feature flags, encryption, the HTTP client and fakes, the scheduler, env handling and testing all match or beat Laravel and Rails.

## What only spacefn does

The advantages are real: no mainstream full-stack framework offers them.

- **One app, three clouds, no infra code.** `infra/app.ts` lists Apps and Resources. The same app deploys to Workers with D1, KV, R2 and Queues, to Docker, or to Lambda with SQS, DynamoDB and S3. A Worker, queue or bucket is never written by hand. Laravel needs Forge, Vapor or Cloud for this, and Rails needs Kamal. Neither targets the edge. (`5-deployment/4-infrastructure.md`)
- **Resources are type-checked.**
  - An App binds only what its `uses` lists. Dispatching to a queue it doesn't use is a type error.
  - A missing env var fails the deploy before anything changes.
  - Production data survives `destroy`.
- **SQL that is checked against the migrations.** `.sql` files and `` sql`...` `` templates are typed by spacefn's own parser, in `space check` and live in VS Code. Drift between a Model and the migrations is a type error. Neither Eloquent nor ActiveRecord catches a wrong column before runtime.
- **Access must be declared on every Command and Query.** A missing check fails the build. Laravel and Rails leave authorization opt-in.
- **Effect underneath.**
  - Typed errors and dependency injection make `testApp` simple. Mail, jobs, the HTTP client and storage swap to in-memory versions without mocking.
  - Retries, timeouts and breakers come built in.
- **Observability included.** Observe is a self-hosted dashboard with N+1 detection, slow SQL, job traces and mail preview, built on OTel. In Laravel the closest is Telescope plus Pulse plus a vendor, and in Rails a vendor.
- **Per-tenant databases** with lazy opening (`open: "manual"`). `examples/mini-shopify` runs one database per shop on Turso. Laravel and Rails need packages for this.
- **Live Queries.** A Page's query re-runs when an Event fires, with no channel code.
- **Docs ship with the app.** `space docs` and `docs/`, the `AGENTS.md` in the template, and a VS Code extension that knows the Kit, the theme tokens, Datastar and SQL.

Some differences are neither better nor worse:

- Explicit wiring in `entry.ts` (listeners, jobs, services) instead of auto-discovery.
- Effect UI or Datastar instead of Blade or ERB.
- Forward-only migrations.
- Schema instead of rule strings.

Each is a design choice. It costs some convenience and buys some explicitness.

The edge runtime is an advantage with costs attached: no D1 transactions, PBKDF2 capped at 100k, and Lambda streams that end before the Function times out.

## Roadmap: what to build next

These are in priority order. Each is sized to land in a few PRs.

1. **ORM: `belongsToMany` with a pivot table, `paginate()`, and scopes.** These unblock the most app code. Add soft deletes (`deletedAt` plus a default scope) and `upsert` in the same pass.
2. **Mail: SMTP, SES and Cloudflare Email drivers, plus attachments.** Then make `Mail.send` able to run as a queued Job. This closes the gap between the matrix and the code.
3. **Notifications.**
   - A `Notification.Class` that sends to channels: mail, database (with a notifications table and a `make:notification` generator), and a webhook/Slack channel.
   - It should build on Mailable and Job.
4. **The D1 transaction story.**
   - Either a `Db.batch` API that can be checked for atomicity, with docs on how to make a read-then-write safe, or make the Durable Object driver the recommended choice when you need transactions.
   - Today this hazard is documented, but it sits in the default driver.
5. **Roles and policies.**
   - A small `Policy.for(Model, {...})` with roles on the user, and a `make:policy` generator.
   - It should plug into the existing `access` declaration.
6. **Storage: signed URLs and streaming uploads.** Then an `Attachment` column or Model that stores in the Bucket, with image variants on CF Images or `sharp` on Node.
7. **Job uniqueness, batches and chains.** Add Node queue concurrency, and `jobs:failed`/`jobs:retry` on Cloudflare (backed by a DLQ) and on AWS.
8. **`space console` REPL and `space make:resource` CRUD scaffold.**
   - The REPL is the App's services in an Effect-aware REPL.
   - The scaffold covers Model, migration, queries, pages and a test.
   - Together they cover daily ops and the "admin panel in an hour" expectation.
9. **Small items:**
   - locks (`Cache.lock`)
   - an app-wide 404 route
   - maintenance mode
   - throttle middleware for routes
   - a locale prefix in URLs
10. **Realtime channels.** Private and presence channels over Durable Object WebSockets on CF and over a WebSocket server on Node, authorized by the same `access` functions. This is the most work, so it goes last.
