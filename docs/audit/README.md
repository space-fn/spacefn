# v1 audit

Everything that runs in production is read file by file before v1, one step at a time.
This file is the plan and the fix list. Findings are added under [Fix list](#fix-list) as each step is audited; nothing is fixed before its step is agreed.

Status: **step 1 audited; its four P1s (S1 to S4) are fixed and committed (`1ad3cfb`, `57a6eb7`, `bc7932b`, `f26ae40`). Its P2s are fixed and committed (`669fd1c` to `615ef7f`), except S6 and S8 (partly), S9 (by design) and S16 (step 5); new: S22. The P3s (S17 to S20) wait. Step 2 audited: its P1 (H1) is fixed and committed; its P2s (H2 to H6) are fixed, H5 partly (the body is still buffered); the P3s (H7 to H15) are open; step 3 audited: its P1s (D1, D2) are fixed and committed; its P2s (D3 to D7) are fixed and committed; the P3s (D8 to D13) are open; step 4 audited: no P0 or P1, its five P2s (A1 to A5) are fixed; the twelve P3s (A6 to A17) are open; steps 5 to 10 not started.** (Started 2026-12-06.)

## How each step is audited

Every step does the same five things, in this order.

1. **Read** every file of the step, with its tests. Line counts below say how much that is.
2. **Compare** with how the reference frameworks solve the same problem (see [References](#references)). The question is "what do they guard against that we don't", not "do we look the same".
3. **Effect check.** For each hand-rolled piece, look for an official Effect module that does it. If one exists and fits, the fix is to use it and keep only spacefn's thin, conventional API over it. If it doesn't fit, write down why.
4. **Run it** on all three platforms, against real services where the step touches one:
   - **Node/Bun**: the built server of `examples/services-bun` and `examples/starter-bun`, under both `node` and `bun`.
   - **Cloudflare**: the built Worker in local workerd (miniflare, `nodejs_compat`), with real bindings emulated: `examples/services-cloudflare`, `examples/starter-cloudflare`, `examples/datastar`.
   - **AWS**: the Lambda handler called with real event shapes (API Gateway/Function URL, SQS, EventBridge): `examples/services-aws`. Nothing is deployed to a real account unless asked.
   - **Databases**: the local docker compose stack: Postgres 18 (`services-postgres-1`), libSQL (`services-turso-1`), Redis 8 (`services-redis-1`); plus PGlite, D1 and Durable Object SQLite in workerd.
5. **Record** each finding in the fix list with a severity, then fix the agreed ones in small commits (`pnpm check`, `pnpm test` after each).

Severity: **P0** security hole or data loss · **P1** wrong behaviour in production · **P2** hardening, missing guard, platform difference · **P3** cleanup, duplication of Effect, docs.

## Steps

Ordered so the request path and Cloudflare (the primary deploy target) come first. `src/` is `packages/spacefn/src/`.

### 1. Platform runtimes

How an app boots, serves, consumes queues, runs schedules and shuts down on each platform.

| Platform   | Files                                                                                                                                                    | Lines |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| Cloudflare | `src/cloudflare/` (bindings, bus, db, rate-limiter, storage, worker)                                                                                     | 600   |
| Node/Bun   | `src/node/` (app, blob, bus, db, kv, queue, rate-limiter, scheduler, serve, state)                                                                       | 878   |
| AWS        | `src/aws/` (lambda, storage)                                                                                                                             | 663   |
| Shared     | `src/app.ts`, `app-layer.ts`, `app-config.ts`, `apps.ts`, `platform.ts`, `runtime.ts`, `entries.ts`, `manifest.ts`, `resource.ts`, `env.ts`, `errors.ts` | —     |

Check:

- Boot: build once, failed build is retried, config errors are readable, secrets never logged.
- Shutdown: SIGTERM drains requests and in-flight jobs (Node/Bun); Lambda freeze/thaw keeps no dead sockets; Worker `waitUntil` work finishes.
- Client IP and scheme: which proxy headers are trusted on each platform, and can a client forge them.
- The same app behaves the same on all three: a capability matrix (Kv, Blob, Bucket, Queue, Bus, RateLimiter, Mail, Db, Schedule) with every gap written down.
- File-backed Node services (`kv`, `blob`, `queue`, `state`): atomic writes, crash safety, more than one process.
- Lambda: event parsing (base64 bodies, multi-value headers, cookies), partial batch failures for SQS, cold start cost, response size limits.
- Unhandled errors: every fallback response carries the security headers.

Compare: Laravel Octane (long-lived workers, state leaks between requests), Rails Puma/Rack boot and shutdown, NestJS lifecycle hooks and `enableShutdownHooks`, Hono's Workers and Lambda adapters, `@effect/platform-node` `NodeHttpServer`/`NodeRuntime`.

Effect check: `node/serve.ts` vs `HttpServer` + `NodeRuntime.runMain`; `env.ts` vs `Config`/`ConfigProvider`; `node/kv.ts` vs `persistence/KeyValueStore` (file system layer); `node/queue.ts` vs `persistence/PersistedQueue`; `node/scheduler.ts` vs `Cron` + `Schedule`; `errors.ts` vs `http/ProblemDetails`.

### 2. HTTP request path

`src/http/` (access, api, app, bind, body, csrf, health, input, middleware, multipart, respond, route, static, ui) — 2,020 lines.

Check:

- Routing: path normalisation, encoded slashes, trailing slash, method override, HEAD/OPTIONS, 404 vs 405.
- Body: size limits on every platform, content-type checks, JSON depth, slow bodies, decompression.
- Multipart: file count, field count, size per file and total, filename handling, type sniffing.
- CSRF: origin check, which requests are exempt, cookies' `SameSite`, `Secure`, `HttpOnly`, prefix.
- Access: default deny, a route with no `access` cannot ship, per-method access.
- Responses: security headers, CSP, cache headers on private pages, redirects (open redirect), error bodies (no stack, no SQL).
- Static files: traversal, dotfiles, symlinks, range requests, ETag, immutable caching of hashed assets.
- Health: `/up` leaks nothing and cannot be used to hammer resources.

Compare: Laravel `Illuminate\Http`, `VerifyCsrfToken`, `ValidatePostSize`, `TrustProxies`, `TrustHosts`; Rails `ActionDispatch` (`HostAuthorization`, `RequestForgeryProtection`, `ActionDispatch::Static`), `rack`, `rack-protection`; NestJS + `helmet`, `multer`/`busboy`, `csrf-csrf`.

Effect check: `multipart.ts` vs `http/Multipart`; `static.ts` vs `http/HttpStaticServer` + `Etag`; cookies vs `http/Cookies`; `middleware.ts` vs `http/HttpMiddleware`; `api.ts` vs `http-api` (`HttpApi`, `HttpApiSecurity`, `OpenApi`); tracing headers vs `http/HttpTraceContext`.

### 3. Database

`src/db/` (connection, database, libsql, pglite, postgres, migrate, resource, `model/`) — 1,831 lines; `src/sql/` (split, query-file, infer, params, error, `schema/`, `node/`) — 1,696 lines; `src/cloudflare/db.ts`, `src/node/db.ts`, `src/infra/db.ts`, `src/infra/neon.ts`.

Driver × platform matrix, every cell run for real:

|                          | Node/Bun | Cloudflare | AWS |
| ------------------------ | -------- | ---------- | --- |
| Postgres (compose)       |          |            |     |
| Neon (HTTP)              |          |            |     |
| libSQL / Turso (compose) |          |            |     |
| PGlite                   |          | n/a        | n/a |
| D1                       | n/a      |            | n/a |
| Durable Object SQLite    | n/a      |            | n/a |

Each cell: single statement, transaction, nested transaction (savepoint), rollback on failure, rollback on interruption, 20 concurrent requests, connection loss and recovery, no leaked connections, type round trip (int8, numeric, json, bytea/blob, timestamp with zone, boolean, null).

Check:

- Connections: pool size per platform, Lambda freeze, Workers per-request sockets, timeouts, TLS (`sslmode`, certificate checks).
- Migrations: ordering, locking between instances, a failure half way, dollar quoting and statement splitting, down migrations, running on deploy vs on boot.
- Model and query builder: every value is a bound parameter; identifiers (columns, order by, table names) can never come from request input; mass assignment; N+1; encrypted and translated columns.
- SQLite vs Postgres differences the Model hides or leaks.
- Errors: unique/foreign key violations map to typed errors; no SQL in responses.

Compare: Laravel `Illuminate\Database` (Eloquent, Migrator, `DB::transaction` retries on deadlock), Rails ActiveRecord (connection pool reaper, advisory lock in migrations, `strong_parameters`), NestJS with Drizzle/Prisma/TypeORM, `postgres.js` and `pg` on Workers/Lambda.

Effect check: `migrate.ts` vs `sql/Migrator`; `model/` vs `sql/SqlModel`, `SqlSchema`, `SqlResolver` (batching for N+1); `sql/split.ts` and `params.ts` vs `sql/Statement`; streaming vs `SqlStream`.

### 4. Auth and crypto

`src/auth/` (auth, encoding, oauth, password, signed-token, totp) — 1,186 lines; `src/services/crypt.ts`; `src/http/access.ts`; `src/infra/make/auth-templates.ts`; `src/infra/commands/key.ts`.

Check:

- Passwords: algorithm and cost against current OWASP numbers, cost on Workers CPU limits, rehash on login, timing-safe compare, length limits.
- Sessions: id entropy, rotation on login, fixation, expiry (idle and absolute), revocation, cookie flags, storage per platform.
- Signed tokens: constant-time verify, expiry, purpose binding, key rotation.
- Password reset and email verification: single use, expiry, no user enumeration, rate limits.
- TOTP: window, replay of a used code, secret storage, recovery codes.
- OAuth: state, PKCE, nonce, redirect URI check, account linking by unverified email.
- App key: generation, rotation with old keys still decrypting, what breaks if it leaks.
- Brute force: login, reset and TOTP are rate limited by default.

Compare: Laravel Fortify, Sanctum, Socialite, `Illuminate\Hashing`, `Illuminate\Encryption`; Rails `has_secure_password`, `ActiveSupport::MessageVerifier`/`MessageEncryptor`, Devise, `rotp`, OmniAuth; NestJS + Passport, `otplib`; Lucia/Oslo and Better Auth for the Workers-shaped answers.

Effect check: `encoding.ts` vs `encoding/Base64Url`, `Hex`; `password.ts` vs `crypto/Password`, `Kdf`; `signed-token.ts` vs `crypto/Mac` or `jose/Jws`/`Jwt`; `totp.ts` HMAC vs `crypto/Mac`; random ids vs `crypto/SecureRandom`; OAuth ID tokens vs `jose/Jwks`.

### 5. Services

`src/services/` (blob, bucket, bus, cache, crypt, feature, http, kv, mail, queue, rate-limiter) — 1,642 lines, with each platform's implementation from step 1.

Check:

- Kv/Cache: TTL semantics equal on all platforms, stampede protection, key limits, serialisation.
- Blob/Bucket: key traversal, content type and disposition on download, signed URLs (expiry, method), size limits, streaming without buffering.
- Queue/Bus: at-least-once handling, message size limits per platform, ordering, poison messages.
- RateLimiter: algorithm, atomicity under concurrency, the key (IP behind a proxy), fail open or closed.
- Mail: header injection, HTML escaping in templates, dev mail never sends for real, provider errors and retries.
- Outbound HTTP (`http.ts`): timeouts, retries only when safe, SSRF when the URL comes from a user, response size.
- Feature flags: evaluation is consistent within a request, storage, default when the store is down.

Compare: Laravel Cache, Filesystem (Flysystem), `RateLimiter`, Mail, HTTP client, Pennant; Rails ActiveStorage, `ActiveSupport::Cache`, Solid Cache, ActionMailer, Rack::Attack, Flipper; NestJS `@nestjs/throttler`, `cache-manager`.

Effect check: `cache.ts` vs `Cache` / `persistence/PersistedCache`; `kv.ts` vs `persistence/KeyValueStore` (already imported: confirm how much is wrapped); `rate-limiter.ts` vs `persistence/RateLimiter`; `http.ts` vs `HttpClient` retry/timeouts and `persistence/CircuitBreaker`; `queue.ts` vs `persistence/PersistedQueue`; `bus.ts` vs `PubSub`.

### 6. Jobs, events, schedule

`src/jobs/` (job, event, schedule) — 939 lines; consumers in `cloudflare/worker.ts`, `node/queue.ts`, `node/scheduler.ts`, `aws/lambda.ts`, `infra/aws-cron.ts`.

Check:

- Jobs: retries and backoff, max tries, failed-job record, idempotency, timeout, payload schema changes between deploys, a job dispatched inside a transaction that rolls back.
- Batches: one bad message does not fail or re-run the rest (per platform).
- Schedule: cron parsing, timezones and DST, a missed tick, overlap of a slow task, two instances firing the same tick (Node/Bun).
- Events: listener failure isolation, sync vs queued listeners.

Compare: Laravel Queue, Horizon, Scheduler (`withoutOverlapping`, `onOneServer`), `ShouldBeUnique`, `afterCommit`; Rails ActiveJob, Solid Queue, GoodJob; NestJS BullMQ, `@nestjs/schedule`.

Effect check: `schedule.ts` cron parsing and matching vs `Cron`; node scheduler vs `Schedule.cron`; job durability vs `workflow` (`Activity`, `DurableClock`), `persistence/PersistedQueue`, `cluster/ClusterCron`; `event.ts` vs `PubSub` / `eventlog`.

### 7. Frontend

`src/ui/` 1,071 · `src/pages/datastar.ts` 196 · `src/datastar.ts`, `html.ts`, `assets.ts`, `ui.ts` · `src/lang/` 658 · `src/kit/` 17,236 (141 files: components, blocks, client, core, styles).

Check:

- Escaping: every interpolation into HTML, attributes, URLs, inline JSON and `<script>`; the raw/trusted escape hatch and who can reach it.
- Forms: CSRF on every form, validation errors, old input, file inputs, double submit.
- Datastar/SSE: stream teardown when the client leaves, back-pressure, signals from the client treated as untrusted, per-platform streaming limits (Lambda, Workers).
- Assets: manifest lookup, hashed names, CSP compatibility (inline scripts/styles, nonces), source maps not shipped.
- Kit: accessibility of each component (keyboard, focus, ARIA), no native date/time inputs, client script size, polyfills, behaviour without JS, RTL and long text.
- Lang: locale negotiation, missing keys, plural rules, interpolation escaping, date/number formatting per locale.
- Browsers: checked in a real browser, not only in tests.

Compare: Rails ActionView (`html_safe`, `sanitize`), Hotwire/Turbo; Laravel Blade (`{{ }}` vs `{!! !!}`), Livewire, Inertia; Phoenix LiveView for the streaming model; WAI-ARIA APG and Base UI/Radix for Kit.

Effect check: `html.ts` vs `effect/ui/html` (already used: confirm no second escaper); SSE framing vs `encoding/Sse`; `lang/format.ts` vs `Intl` (platform, not Effect).

### 8. Observe

`src/observe/` (basin, clickhouse, client, dashboard, db, ingest, otlp, resource, runtime, service, store) — 2,101 lines; `src/telemetry.ts`, `src/observe.ts`.

Check:

- Ingest: who may post telemetry (auth), body limits, a flood from one app, malformed OTLP, the browser endpoint (origin, abuse).
- Dashboard: access control, every query bounded and parameterised, stored telemetry rendered as text (stack traces, SQL, mail HTML previews are attacker-influenced).
- Data: PII and secrets in spans/logs (headers, query text, params), sampling, retention and pruning, rollup correctness (percentiles, hour buckets, timezones).
- Stores: each of db, Basin, ClickHouse on the platforms it claims; behaviour when the store is down (the app must not slow or fail).
- Export: flush on Workers/Lambda, batch size, back-off, no telemetry loss on shutdown.

Compare: Laravel Telescope, Pulse, Nightwatch; Rails `ActiveSupport::Notifications`, Mission Control; Sentry and OpenTelemetry Collector for ingest rules.

Effect check: `otlp.ts` (hand-written OTLP JSON, no imports) vs `observability/OtlpSerialization`, `OtlpTracer`, `OtlpLogger`, `OtlpMetrics`, `OtlpResource`; metrics vs `Metric` + `PrometheusMetrics`.

### 9. Build, deploy and CLI

`src/infra/` (52 files, 5,880 lines: alchemy, aws, aws-cron, build, check, clean, cli, cloudflare, console, db, dev-bun, neon, stack, vite, vite-kit, `commands/`, `make/`) and `src/codegen/` (16 files, 1,964 lines). Not all of it runs in production, but it decides what does.

Check:

- What the build ships: no source, tests, `.env` or dev-only routes in the output; server code never reaches the client bundle.
- Deploy: least privilege (IAM on AWS, bindings on Cloudflare), secrets as secrets and not plain vars, stage isolation, a failed deploy leaves the old version serving, migrations vs deploy order.
- Dev-only code is unreachable in production (`dev` flag, mail previews, Observe dev mode).
- Codegen: output is deterministic, route file names cannot inject code, generated types match runtime.
- CLI: destructive commands confirm, `space console` and `migrate` against production.

Compare: Laravel Vapor and Artisan, Rails Kamal and `bin/rails`, SST, Wrangler, Nest CLI.

Effect check: `cli.ts` already on `effect/cli`: confirm no hand-rolled argument parsing or prompts left; process spawning vs `process/ChildProcess`.

### 10. Testing kit, scaffolds and dependencies

`src/testing/` 516 · `packages/create-spacefn` · `packages/vscode-spacefn` · `packages/docs` · the examples.

Check:

- Testing helpers cannot be imported into production code; fakes behave like the real services (step 5).
- A freshly scaffolded app on each platform builds, passes its own tests and has safe defaults (no placeholder secrets).
- Dependencies: `pnpm audit`, pinned beta packages (Alchemy `2.0.0-beta`, `@distilled.cloud/aws` rc), licences, what is in `dependencies` vs `devDependencies`, package `exports` and published files.
- Docs say what the code does for every finding fixed in steps 1–9.

Effect check: test clock and console vs `effect/testing` (`TestClock`, `TestConsole`).

## References

Shallow clones go in `~/temp/`, fetched when a step first needs them. They are read, never run.

| Framework   | Repos                                                                                                                                              |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Laravel     | `laravel/framework`, `fortify`, `sanctum`, `socialite`, `horizon`, `telescope`, `pulse`, `octane`, `pennant`                                       |
| Rails       | `rails/rails`, `rails/solid_queue`, `rails/solid_cache`, `rack/rack`, `rack/rack-attack`, `heartcombo/devise`                                      |
| NestJS      | `nestjs/nest`, `nestjs/throttler`, `nestjs/schedule`, `nestjs/bull`, `helmetjs/helmet`, `jaredhanson/passport`                                     |
| Edge-native | `honojs/hono`, `pilcrowonpaper/oslo`, `better-auth/better-auth`, `porsager/postgres`                                                               |
| Effect      | `effect@4.2.0` source in `node_modules` (crypto, encoding, jose, persistence, sql, http, http-api, observability, workflow, cluster, cli, testing) |

## Fix list

### Fixed and committed

| Area       | Fix                                                        | Commit    |
| ---------- | ---------------------------------------------------------- | --------- |
| http       | `/up?deep` pings resources at most every 5 seconds         | `232f202` |
| rate-limit | count per process when no RateLimiter answers              | `1f78bd1` |
| observe    | isolate browser error groups, upsert rollups               | `27f7f93` |
| sql        | keep Postgres dollar-quoted bodies whole in migrations     | `6af6af9` |
| db         | go on when another instance applies a migration first      | `77a12ea` |
| crypt      | bind an encrypted Model field to its column                | `9bba152` |
| http       | drop a claimed upload type its bytes do not prove          | `e2c580a` |
| http       | refuse an http origin for an https app in csrf             | `246e5be` |
| http       | send Referrer-Policy, and HSTS over https, by default      | `02f5a84` |
| auth       | expire the caller's cookie when logoutAll ends its session | `1ef6eaf` |
| auth       | spend the OAuth state cookie, hide the provider's error    | `754f065` |
| node       | do not serve dotfiles from the client build                | `e13e122` |
| ci         | pin workflow actions to commits                            | `3dbbd9e` |
| build      | override minimatch for vsce                                | `5c26e05` |

### Fixed and committed: Cloudflare pass

Commits `7520919` (C1), `01889d5` (C2), `171d29d` (C3, C5), `72d3dc8` (C4).

| #   | Sev | Area          | Fix                                                                                                                                                                                                      |
| --- | --- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | P1  | cloudflare    | A Worker whose first start failed answered 500 until the isolate died; it now builds the app again on the next event                                                                                     |
| C2  | P1  | cloudflare    | Static assets skipped the Worker and so had no security headers, and `.vite/manifest.json` was public; the client build now emits `_headers` and `.assetsignore`                                         |
| C3  | P2  | cloudflare    | No way to set a custom domain or turn off `workers.dev`; `Cloudflare.with({ domain, workersDev })`                                                                                                       |
| C4  | P1  | cloudflare/db | Postgres on Workers pooled sockets across requests, so every second request hung; each statement or transaction now opens its own connection (proven in workerd against Postgres; no automated test yet) |
| C5  | P2  | cloudflare    | Compatibility date is pinned and can be set                                                                                                                                                              |

### Step 1 findings: platform runtimes

Audited 2026-12-06. Every file under `node/`, `cloudflare/`, `aws/`, `infra/node.ts`, `infra/aws.ts`,
`app-layer.ts` and the shared handler was read. "Proven" means it was reproduced by running the built
app: `services-bun` and a scratch app on Bun 1.4.5 and Node 26, the `services-aws` Function called with
Function URL, SQS and schedule events against the compose Postgres, and (in the Cloudflare pass) workerd.
Compared with Laravel's `Queue/Worker.php` and `Console/Scheduling`, Puma, Solid Queue and Hono's
static middleware (shallow clones in `~/temp/`). The four P1s (S1 to S4) are fixed and committed; the status column says where each P2 stands.

| #   | Sev | Platform | Finding                                                                                                                                                                                                                                                                                                     | Proof  | Status                                                                                                                                                                                                                            |
| --- | --- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1  | P1  | aws      | A Function whose first start failed (database down, a missing variable) answers 500 to every later request, queue batch and schedule run until Lambda recycles the instance, even once the cause is gone. Same bug as C1: `aws/lambda.ts` keeps the failed runtime in `app ??= makeApp()`                   | proven | fixed: a runtime whose build failed is dropped, so the next event builds the app again (as C1). Proven: 500 with the database down, 200 on the same instance once it is back                                                      |
| S2  | P1  | aws      | The Function serves dotfiles of the client build: `/.vite/manifest.json` and `/.env` answer 200. The Node guard from `e13e122` was never added to the copy of `staticFile` in `aws/lambda.ts`. Fix by having one implementation                                                                             | proven | fixed: one `clientPath` guard in the core (`http/static.ts`) that both servers call. Proven: `/.vite/manifest.json` and `/.env` answer 404, `/robots.txt` 200                                                                     |
| S3  | P1  | node     | SIGTERM never finishes while a stream is open (a live page, SSE): `server.stop()` waits for it, so the process was still alive after 40 s, Docker kills it at its stop timeout, and `dispose` (telemetry flush, database close) never runs. Puma has `force_shutdown_after`; there is no drain timeout here | proven | fixed: `node.drainTimeout` (default 10 s), then open connections are closed. Proven: with an SSE stream open and a 3 s timeout the server exited 3.1 s after SIGTERM, code 0                                                      |
| S4  | P1  | node     | Every container starts its own `schedule` child, so two containers on one state database both ran the task in the same minute. Laravel has `onOneServer` (a lock in the cache); the shared state database can hold the same lock                                                                            | proven | fixed: a cron's minute is claimed in the state database (`space_schedule`) before it runs. Proven: two servers on one state database ran the task once a minute                                                                   |
| S5  | P2  | node     | SIGTERM cuts a running Job at once (`[job] INTERRUPTED` 0.1 s after the signal) and it runs again from the start on the next boot. Laravel sets `shouldQuit` and finishes the Job in hand; Solid Queue waits `shutdown_timeout`. A deploy therefore re-runs every Job in flight                             | proven | fixed: on SIGTERM the Job or task in hand finishes (up to `node.drainTimeout`), unstarted messages of the batch go back to the queue. Tested                                                                                      |
| S6  | P2  | node     | The "Node Platform" runs on Bun only: `node dist/server/index.js` dies with `Bun is not defined` (`Bun.serve`, `Bun.file` in `node/serve.ts`). Either name it Bun everywhere or serve through `node:http` when Bun is absent                                                                                | proven | partly: `serve` outside Bun now fails with a message that says to start it with `bun` (proven on Node 26). Naming it Bun, or serving through `node:http`, is still to decide                                                      |
| S7  | P2  | all      | Queue delay differs silently: AWS clamps to 900 s (a Job delayed a day runs after 15 minutes), Cloudflare rejects above 12 hours, Node takes any. Needs one rule: either the framework re-delays until due, or `dispatch` fails loudly above the platform's limit                                           | read   | fixed: a Job delayed past the limit (AWS 15 min, Cloudflare 12 h) is delayed again until it is due; a plain `Queue.send` above the limit fails with a clear error instead of being clamped. Tested                                |
| S8  | P2  | aws      | `toRequest` takes host and client address from the Function URL's own `requestContext`, so behind CloudFront or a custom domain the app sees the `lambda-url` host (origin checks, absolute URLs, OAuth redirects) and CloudFront's address (rate limits). `infra/aws.ts` has no domain option at all       | read   | partly: with `trustProxy` set, the host is read from `X-Forwarded-Host`. No domain or CloudFront option in `infra/aws.ts` yet (step 9), and the client-address hop count behind CloudFront is not verified                        |
| S9  | P2  | aws      | With the database down, `/up` and static files fail too, since both are served through the app's runtime. Also true on Node at start (the process exits) but not on Cloudflare (assets skip the Worker)                                                                                                     | proven | by design: `/up` says the app can serve, and it cannot without its services. On AWS static files go through the Function; a CDN in front (step 9) is the fix for those                                                            |
| S10 | P2  | node,aws | The last-resort 500 (`node/app.ts` fetch catch, `aws/lambda.ts`) has no security headers. Same as O1; fix the three together                                                                                                                                                                                | proven | fixed: one `internalError` in the core, with the security headers, used by all three platforms. Tested on each                                                                                                                    |
| S11 | P2  | node,aws | `staticFile` exists twice and has no `ETag`/`Last-Modified` (unhashed files are `no-cache` with nothing to revalidate against, so always a full download) and ignores `Range` (answers 200). Effect's `HttpStaticServer` does both: see E12                                                                 | proven | fixed: one `fileResponse` in the core with a strong `ETag`, `Last-Modified`, 304 and single `Range` (206, 416). Proven on the Bun build: 304 for `If-None-Match`, 206 for `bytes=0-9`, 416 past the end                           |
| S12 | P2  | node     | Scheduled tasks overlap: each minute's run is forked, so a task slower than its interval runs beside itself (Laravel: `withoutOverlapping`), and SIGTERM cuts a running task                                                                                                                                | read   | fixed: a task holds a lock in the state database (`space_lock`) while it runs, so a slow task skips its next run instead of overlapping, across servers too; SIGTERM lets it finish. Cloudflare and AWS can still overlap. Tested |
| S13 | P2  | node     | `node/blob.ts`: the file name is the URL-encoded key, so a long key fails with `ENAMETOOLONG`; data and metadata are two renames, so a reader can pair new metadata with old data; `.tmp` files stay after a crash; `list` reads the whole directory                                                        | read   | fixed: one file per object (metadata line, then bytes) with one rename; a long key is named by its hash; stale `.tmp` files are swept; the old two-file layout is still read. `list` still reads the directory. Tested            |
| S14 | P2  | node     | `node/queue.ts` stores bodies with `node:v8` serialize, whose format is tied to the runtime and its version: a message written before a Bun upgrade may not read after it, and an unreadable body is dropped                                                                                                | read   | fixed: queue bodies are JSON text on every platform; a body that is not JSON data (a `Date`, a `Map`, a function) fails at `send` with its path. Messages stored the old way are still read. Tested                               |
| S15 | P2  | aws      | RateLimiter counters share the Kv DynamoDB table under `rate:<key>:<start>`, so an app's own Kv key of that shape collides with a counter                                                                                                                                                                   | read   | fixed: a Kv key starting with `rate:` or `kv:` is stored behind `kv:`, so it cannot meet a counter. An existing item under such a key is no longer read. Not tested against DynamoDB                                              |
| S16 | P2  | all      | No streaming on Blob: `get` reads the whole object into memory on every platform (128 MB on a Worker), and a Lambda response is whole and base64 (about 4.5 MB). To design in step 5                                                                                                                        | read   | open                                                                                                                                                                                                                              |
| S17 | P3  | all      | `X-Forwarded-Proto: https` from any client turns HSTS on over plain http (browsers ignore it there). Harmless alone; check in step 2 that nothing else trusts `isHttps` (Secure cookies)                                                                                                                    | proven | open                                                                                                                                                                                                                              |
| S18 | P3  | node     | `node/bus.ts` keeps an unbounded buffer per subscriber and polls the state database every 250 ms; on AWS `Bus.publish` is a silent no-op. A table of what each platform cannot do belongs in the docs                                                                                                       | read   | open                                                                                                                                                                                                                              |
| S19 | P3  | cf       | Workers KV raises a TTL under 60 s to 60 s and reads are eventually consistent; `SpaceRateLimiter` is one Durable Object per attacker-chosen key. Check the Kv users (cache, lang overrides, sessions) in steps 4 and 5                                                                                     | read   | open                                                                                                                                                                                                                              |
| S20 | P3  | aws      | Postgres pool of 2 per instance and no reserved concurrency: a burst of instances can use up `max_connections`. To test with a frozen and thawed pool in step 3                                                                                                                                             | read   | open                                                                                                                                                                                                                              |
| S21 | P2  | node     | Two servers started in the same second on one state database file: the second exits with `SQLITE_BUSY: database is locked` while both create the tables. The switch to WAL mode does not wait for the lock as other statements do; found while proving S4                                                   | proven | fixed: opening retries the journal-mode switch while another process holds the lock. Tested                                                                                                                                       |
| S22 | P2  | node     | The server build leaves `@libsql/client` external, but an app does not depend on it itself: under pnpm's strict `node_modules` `bun dist/server/index.js` fails with `Cannot find module '@libsql/client'` (seen in `examples/services-bun`). Hoisted installs (npm, bun) find it. Found while proving S11  | proven | open                                                                                                                                                                                                                              |

Checked and fine: `X-Forwarded-For` is ignored unless `trustProxy` is set, and then read from the right
(proven); path traversal on static files (`..`, `%2e%2e`, `..%2f`) answers 404 (proven); bucket names are
validated, so `node/blob.ts` cannot be walked out of its directory; the Dockerfile runs as `bun`, not
root, and has a health check; a Lambda batch for an unknown queue is rejected, not acknowledged; Lambda
IAM statements are scoped to the App's own resources.

Leads for later steps, seen while running: `POST /notes` on AWS inserted the row and then answered 500
because the cache invalidation failed (step 5); production logs are pretty-printed, multi-line, on Bun
and Lambda instead of one JSON object per line (step 8); a Job that runs out of tries is only logged,
with no failed-jobs record (step 6).

Effect check for this step: E5 (own cron matcher vs `Cron.match`/`Cron.next`), E11 (Node Kv vs
`KeyValueStore.layerSql`; the queue vs `PersistedQueue`, which has no SQL store, so keep ours) and E12
(`HttpStaticServer` has ranges, ETags and index files) are confirmed. E7: Effect's `RateLimiter` has
memory and Redis stores only, so the SQLite, Durable Object and DynamoDB limiters stay, but they should
share its algorithm and its token-bucket option. `@effect/platform-node` is installed only through
Alchemy, and there is no `@effect/platform-bun`: using `BunHttpServer` for S3 and S6 means a new dependency.

### Step 2 findings: HTTP request path

Audited 2026-12-06. Every file under `http/` was read. "Proven" means it was reproduced by running: a
scratch App with a route per case, served in memory on Node 26 and Bun 1.4.5, and as a bundled Worker in
local workerd (miniflare). Not run for this step: the Lambda bundle (it runs the same handler on Node),
slow request bodies, and a CDN in front. Compared with Rails (`redirect_to`, `ActionDispatch` cache and
header defaults, `HostAuthorization`), Rack (`QueryParser`, the multipart limits), helmet and Laravel
(shallow clones in `~/temp/`). H1 to H6 are fixed (H5 partly); the P3s are open.

| #   | Sev | Platform  | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Proof                                          | Status                                                                                                                                                                                                                                |
| --- | --- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H1  | P1  | all       | A response header value the runtime refuses leaves the request unanswered, with no 500. A line break in a value does it everywhere (`redirect(next)` with `%0d%0a` in `next`); a character past Latin-1 does it on Bun, Node and so Lambda (`content-disposition` with an uploaded file's name such as `résumé✓.pdf`). Effect's `HttpEffect.toWebHandlerWith` calls `Response.toWeb` where a throw is lost, so the promise never resolves. On Bun the connection hangs until the idle timeout, on Lambda until the Function's timeout, on Workers the runtime answers its own "code had hung" 500. To fix in spacefn: check header values before the response leaves (outermost, beside `withSecurityHeaders`) and answer the logged 500; `redirect` refuses control characters. Report it to Effect | proven (Bun, Node: hang; workerd: runtime 500) | fixed: a response with a header that can't be sent is answered with a logged 500 (`sendable` in `http/middleware.ts`), and `redirect` percent-encodes what `Location` can't carry. Proven again in workerd. Still to report to Effect |
| H2  | P2  | all       | `redirect(to)` goes anywhere: `redirect(query.next)` with `//evil.example` answers 303 to it. Rails raises on another host unless `allow_other_host: true`. To do: same-origin paths only by default, another host by an explicit option                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | proven                                         | fixed: `redirect` throws `REDIRECT_EXTERNAL` unless the target is a path of the App (`/x`, `?x`, `#x`; not `//x` or `/\\x`) or `{ external: true }` is passed                                                                         |
| H3  | P2  | all       | Pages, Endpoint answers and RPC answers carry no `Cache-Control`. Rails sends `max-age=0, private, must-revalidate` and Laravel `no-cache, private` by default. A CDN that caches without the header (CloudFront's default behaviour keeps such answers for a day) could give one user's page to another. To do: `private, no-cache` unless the response sets its own                                                                                                                                                                                                                                                                                                                                                                                                                                | read; headers proven absent                    | fixed: `private, no-cache` on every answer that sets no `Cache-Control`                                                                                                                                                               |
| H4  | P2  | all       | The router ignores case, a trailing slash and doubled slashes (`HttpRouter`'s defaults; `routerConfig` only sets `maxParamLength`): `/HELLO/` and `//hello` serve `/hello`. Access is checked per file, so nothing inside the App is bypassed, but a path rule in front (a Cloudflare WAF, Access or cache rule on `/admin/*`) does not match `/ADMIN`. Rails and Laravel match case exactly. To do: `caseSensitive: true`, and decide between 404 and a redirect for the slashes                                                                                                                                                                                                                                                                                                                    | proven (Node, workerd)                         | fixed: routes match case exactly; doubled and trailing slashes get a 308 to the one path, for every method                                                                                                                            |
| H5  | P2  | all       | Uploads are read with `request.formData()`: the whole body (11 MiB by default) is in memory before any field is looked at, and there is no limit on the number of parts or the size of a text field: 20,000 fields are accepted. JSON and URL-encoded bodies take any number of keys within 1 MiB (50,000 proven). Rack stops at 4,096 parts and 128 files; Effect's `http/Multipart` streams and has `MaxParts`, `MaxFieldSize`, `MaxFileSize` (see E14)                                                                                                                                                                                                                                                                                                                                            | proven                                         | partly fixed: `maxFields` (1000) for forms and multipart, `maxFieldBytes` (1 MiB) for a multipart text field. Left: the body is still buffered (E14), JSON keys are not counted                                                       |
| H6  | P2  | all       | CSRF protection is only there when the App's root `_middleware.ts` adds `csrf()`. The scaffold does, but an App without that file has none, and nothing warns. The session cookie's `SameSite=Lax` stops other sites, not a sibling subdomain. Rails and Laravel check by default. To decide: on by default in `app()` with an opt-out. Where it is on it holds: cross-site, `Origin: null`, `Sec-Fetch-Site: same-site`, another port and a spoofed `Host` are all refused, RPC included                                                                                                                                                                                                                                                                                                            | proven (the matrix)                            | fixed: `app()` runs the check around everything; `csrf: { cookie, origins }` tunes it, `csrf: false` turns it off                                                                                                                     |
| H7  | P3  | all       | Header defaults against helmet and Rails: HSTS has no `includeSubDomains`; no `Cross-Origin-Opener-Policy`, no `X-Permitted-Cross-Domain-Policies: none`; no default `Content-Security-Policy` and no helper to build one with a nonce for the page's own scripts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | read                                           | open                                                                                                                                                                                                                                  |
| H8  | P3  | all       | The 405 for a method a route doesn't handle is answered outside the folder's middleware: `DELETE /admin/secret` behind `authenticated` answers 405 with `Allow: GET` to anyone, which tells which paths exist                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | proven                                         | open                                                                                                                                                                                                                                  |
| H9  | P3  | all       | The 404 message repeats the whole URL with its query (`No route for GET /x?token=abc`); it is escaped in the HTML page, so no XSS, but a mistyped link's token is echoed. To do: the path only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | proven                                         | open                                                                                                                                                                                                                                  |
| H10 | P3  | all       | `Upload.name` is the client's own text (`../../etc/passwd\r\n.html` arrives as sent). Used in a header it meets H1; used as a key or path it is the App's problem. To do: a `safeName`, and say so in the docs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | proven                                         | open                                                                                                                                                                                                                                  |
| H11 | P3  | all       | A NUL byte in a path param passes (`/item/%00` gives `"\u0000"`); Postgres refuses it in text, which is then a 500. Rails answers 400                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | proven                                         | open                                                                                                                                                                                                                                  |
| H12 | P3  | all       | No CORS helper: a preflight `OPTIONS` gets the route's 405. Effect has `HttpMiddleware.cors` (see E16)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | proven                                         | open                                                                                                                                                                                                                                  |
| H13 | P3  | all       | `GET /up?deep` is open to anyone and names each database and bucket in `checks`. The 5 second cache bounds the load. To decide: keep, or put it behind a token                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | read                                           | open                                                                                                                                                                                                                                  |
| H14 | P3  | all       | No allow-list of hosts (Rails `HostAuthorization`, Laravel `TrustHosts`). Nothing in `http/` builds a URL from `Host` today (the CSRF check compares it with `Origin`, which a spoofed `Host` fails); to check again in step 4 for mail links                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | read                                           | open                                                                                                                                                                                                                                  |
| H15 | P3  | aws, node | Body limits differ by Platform and the docs don't say: Lambda takes 6 MB a request, base64 included, so the 10 MiB upload default cannot be reached there; `Bun.serve` runs with its own 128 MiB default for routes that read no body                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | read                                           | open                                                                                                                                                                                                                                  |

Checked and fine: an Endpoint without `access` answers 401 (default deny); a defect, a throw and an
undeclared failure all answer the same `Something went wrong` and are logged with their cause; `HEAD` on
a `GET` route answers 200 with no body; a malformed `%` escape and a param over 1,024 characters answer
404; a 2 MiB body is a 413 with or without `Content-Length` (Node, workerd); a 12 MiB upload is a 413 in
workerd; an unknown content type is a 415; JSON nested 200,000 deep parses without a crash (Node,
workerd); keys named `__proto__` and `constructor` stay plain fields; there is no method override
(`_method`, `X-HTTP-Method-Override`); `/up` skips the middleware for `GET` only; a policy that answers
`false` is a 403 and one that fails a 500, as documented. S17 (`X-Forwarded-Proto` is trusted from
anyone) only decides whether HSTS is sent; no cookie's `Secure` depends on it.

Effect check for this step: cookies are already written with Effect's (`HttpServerResponse.setCookieUnsafe`),
so that half of E12 is dismissed; `middleware.ts` builds on `HttpRouter.middleware` and `api.ts` on
`effect/rpc`, neither is a remake. New candidates E14 to E16 below.

### Step 3 findings: database

Audited 2026-12-06. Read: `db/`, `db/model/`, `sql/split.ts`, `sql/params.ts`, `cloudflare/db.ts`,
`node/db.ts`, `infra/db.ts`, and the TLS and URL code of `@effect/sql-pg`. "Proven" means reproduced by
running: Postgres 18 and libSQL from docker compose and PGlite on Bun, D1 and Durable Object SQLite in
local workerd (miniflare). Not run for this step: Neon and Hyperdrive (they need an account), Postgres
from a Worker and the Lambda bundle (both ran in step 1), a server with TLS on. Not read yet:
`sql/query-file.ts`, `sql/infer.ts`, `sql/schema/`, `sql/node/`, `db/model/factory.ts` and `observe/db.ts`;
`infra/neon.ts` only loads Neon's Alchemy providers. Compared with Rails
ActiveRecord and Laravel `Illuminate\Database` (clones in `~/temp/`). D1 to D7 are fixed; D8 to D13 are open.

| #   | Sev | Platform              | Finding                                                                                                                                                                                                                                                                                                                                                         | Proof                                                                                                                     | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --- | --- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | P1  | all                   | `Model#update` writes back every field of the instance, not only the changed ones (`model.ts`, `input[field] = self[field]`). Two requests that load the same row and change different columns: the later one puts the old value back over the other's change. Rails and Eloquent write only changed attributes                                                 | proven (Postgres, D1, DO SQLite): `name` renamed by one, `price` set by the other, `name` was back to the old value       | fixed: `update` sets only the fields it was given, and the ones that set themselves (`updatedAt`). Proven on Postgres, D1 and DO SQLite: both edits stay                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| D2  | P1  | cloudflare            | `.with()` and `in()` bind one parameter per key and never split the list. D1 and Durable Object SQLite take 100 parameters a query, so eager-loading a relation over more than 100 rows fails with `too many SQL variables`. The limit is 32,766 on libSQL and 65,535 on Postgres. Laravel inlines integer keys (`whereIntegerInRaw`)                           | proven: 90 parents load, 150 fail, `in()` of 101 ids fails (D1, DO); 70,000 fail on Postgres with a clear message         | fixed: on SQLite a list of more than 30 values goes as one JSON array (`IN (SELECT value FROM json_each(?))`); Postgres keeps the plain list. Proven in workerd: 150 parents load and `in()` of 101 ids counts 101 on D1 and DO SQLite                                                                                                                                                                                                                                                                                                                                                                                                                  |
| D3  | P2  | all                   | A unique violation has a different reason on each driver: `UniqueViolation` on Postgres and PGlite, `ConstraintError` on libSQL, `UnknownError` on D1 and Durable Object SQLite. An App cannot catch "already taken" the same way everywhere, and on Cloudflare only by matching the message                                                                    | proven on all five                                                                                                        | fixed: Model and query-file statements, and `transaction`, now give `UniqueViolation` (with `constraint`) on every driver, and a `NOT NULL` or `CHECK` failure as `ConstraintError` on D1 and DO SQLite; read from SQLite's message (`sameReason`). Proven on Postgres, D1, DO SQLite and libSQL. The constraint's name still differs: `items_slug_unique` on Postgres, `items.slug` on SQLite                                                                                                                                                                                                                                                          |
| D4  | P2  | node, aws, cloudflare | A Postgres URL without `sslmode` connects in plain text and never tries TLS (`@effect/sql-pg`: `ssl ?? false`). libpq, so Rails and Laravel, default to `prefer`. `postgres()` has no `ssl` option; the URL is the only way, and the docs' example URL has none. A server that accepts both (Supabase, self-hosted) then gets passwords and data unencrypted    | read; `pg_stat_ssl` says `ssl = false` on the default; `sslmode=require` is refused by a server without TLS, as it should | fixed: a URL without `sslmode` gets `prefer` (TLS with a checked certificate, plain only when the server has none); `postgres()` has `ssl`, and `<BINDING>_SSL=true` refuses a server without TLS. Proven on the compose server (no TLS): the default connects, `ssl: true` and `sslmode=require` are refused. Not run: a server with TLS on. `prefer` does not stop someone who can change the traffic; a database over a public network wants `ssl: true`                                                                                                                                                                                             |
| D5  | P2  | aws, node             | No query has a time limit. On a connection that went silent (a pooled socket after a Lambda freeze, a dropped NAT entry) a query waits forever; the Lambda runs into its own timeout. `postgres()` exposes only `url`, `maxConnections` and `pool`: no statement timeout, idle timeout, connection lifetime or `prepare: false` (PgBouncer in transaction mode) | proven: behind a proxy that stops forwarding, `select 1` was still waiting after 20 s; `pg_sleep(4)` ran its 4 s          | fixed: a Model or query-file statement stops at `timeout` (default 30 seconds, `false` for none) with `StatementTimeoutError` and is cancelled on the server; migrations have no limit. `postgres()` also takes `idleTimeout`, `maxLifetime` and `prepare`, and `<BINDING>_POOL_MAX`, `_QUERY_TIMEOUT`, `_IDLE_TIMEOUT`, `_MAX_LIFETIME`, `_PREPARE` set them per deploy. Proven: `pg_sleep(8)` under a 1 second limit fails in 1.03 s and is gone from `pg_stat_activity`; on a silent socket a 2 second limit answers in 2 s without a pool and 7 s with one (Effect waits 5 s for its cancel), and the next statement works once the network is back |
| D6  | P2  | all                   | App code has no transaction. Each Model call and each query file runs alone; `withTransaction` sits on the connection, which is not exported, and on D1 it fails with `transactions are not supported in D1`. "Create the order and take the stock" cannot be made atomic. Rails `transaction`, Laravel `DB::transaction`                                       | read; the D1 failure is proven                                                                                            | fixed: `MainDb.transaction(effect)`: every Model call and query of that database inside applies or none; one inside another is a savepoint. Proven on Postgres (pooled and `pool: false`), DO SQLite and libSQL: commit, rollback on failure, on a unique violation and on a timeout. D1 has no transactions: there it dies with `DB_TRANSACTION` and a hint                                                                                                                                                                                                                                                                                            |
| D7  | P2  | all                   | `update()` on a row that was deleted meanwhile succeeds and returns `undefined`, typed as the Model                                                                                                                                                                                                                                                             | proven (Postgres)                                                                                                         | fixed: `update()` fails with `NotFound` when the row is gone (type `NotFound                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | SqlError`). Proven on Postgres, D1, DO SQLite and libSQL |
| D8  | P3  | all                   | `placeholders()` and `namedParams()` do not know dollar-quoted strings or `E'...'` escapes, so a `?` or `:name` inside one is taken for a parameter; the jsonb `?` operator cannot be written in a query file (`jsonb_exists` works)                                                                                                                            | proven: `$$is it ?$$` became `$$is it $1$$` and the query failed on its parameter count                                   | open                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| D9  | P3  | all                   | A migration always runs in a transaction, with no way out: `CREATE INDEX CONCURRENTLY` is refused by Postgres. Rails has `disable_ddl_transaction!`, Laravel `$withinTransaction = false`                                                                                                                                                                       | proven                                                                                                                    | open                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| D10 | P3  | all                   | Every failing migration runs twice: `applyMigrations` retries any `SqlError` once. The ledger is created and read (two statements) on every start, which on Workers with plain `postgres` is two connections (O4)                                                                                                                                               | read                                                                                                                      | open                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| D11 | P3  | all                   | Values differ by driver. An integer past 2^53: a string on Postgres (a `number` column then dies, a 500), a `RangeError` on libSQL, silently rounded on D1 and DO SQLite. A blob: `Uint8Array` on Postgres and DO, `ArrayBuffer` on libSQL, a plain array on D1. Postgres `infinity` timestamps come back as the string `Invalid Date`; `numeric` is a string   | proven                                                                                                                    | open                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| D12 | P3  | all                   | `like()` takes the pattern as it is and there is no helper to escape `%` and `_` in user input, so a search for `%` matches every row                                                                                                                                                                                                                           | proven                                                                                                                    | open                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| D13 | P3  | all                   | The migration splitter refuses `BEGIN ATOMIC` function bodies and `ON COMMIT DROP` as transaction statements, and does not know nested comments or `E''` strings                                                                                                                                                                                                | read                                                                                                                      | open                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

Checked and fine: values are bound and names quoted in every Model and query path (no input reaches SQL
as text); `in([])` matches nothing instead of failing; a failed statement rolls its batch or transaction
back on every driver; nested transactions use savepoints (Postgres, libSQL, DO SQLite); interrupting a
transaction rolls it back and cancels the query on the server; a pool whose connections the server killed
answers the next query; 20 concurrent queries share the pool's 5 connections; 20 concurrent write
transactions on libSQL all commit; five instances migrating at once apply a non-idempotent migration
once, because its ledger row is in the same transaction; a migration that fails half-way leaves nothing
behind; an edited migration is refused; certificate checking stays on when TLS is used; `space db fresh`
quotes the table names it drops.

Effect check for this step: E8 is dismissed. Effect's `Migrator` takes integer ids and one transaction (D1
has none), with no checksums; spacefn's runner has both in about 150 lines. E9 is dismissed: Models already are
Effect `Model.Class`, and queries go through Effect's `sql` template. D3 is Effect's to fix for D1 and
Durable Object SQLite (their clients don't classify errors); spacefn maps the message until then
(`sameReason` in `db/connection.ts`), and the query limit is `Effect.timeoutOrElse` around the statement.

Changed by the P2 fixes, for an App that upgrades: a Postgres statement of a Model or query file now fails
after 30 seconds; a Postgres URL without `sslmode` now tries TLS first; `update()` can fail with `NotFound`;
a duplicate on D1, DO SQLite and libSQL is now a `UniqueViolation`, not `UnknownError` or `ConstraintError`.
O3 and O4 stay open.

### Step 4 findings: auth and crypto

Audited 2026-12-06. Read: `auth/` (auth, encoding, oauth, password, signed-token, totp), `services/crypt.ts`,
`http/access.ts`, `infra/commands/key.ts`, and what `space make:auth` writes (`infra/make/auth-templates.ts`,
generated from `examples/mini-shopify`: the users module, the five auth routes and the migration). "Proven" means
reproduced by running: the session and token flow on SQLite and on Postgres 18 (Bun), and passwords, signed
tokens, TOTP and Crypt on Bun and in local workerd. Not run for this step: a real OAuth provider (the flow is
covered by `test/oauth.test.ts`), a real Lambda (the cookie conversion of `aws/lambda.ts` was read and is
tested), and the 100,000 iteration limit of production Workers (local workerd does not have it). Compared with
Laravel Fortify, Sanctum, Socialite and `Illuminate\Hashing`, Rails `has_secure_password` and its authentication
generator, Devise, `rotp`, `@oslojs/otp` and Arctic (clones in `~/temp/`). A1 to A5 are fixed; A6 to A17 are open.

| #   | Sev | Platform  | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Status |
| --- | --- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| A1  | P2  | all       | Token abilities bind only where a handler calls `Auth.can`. `access: "authenticated"` and `currentUser` accept any token, and `Auth.token()` does not look at the caller. Proven: a token with `["orders:read"]` passed an `"authenticated"` route, minted itself a `*` token there, and then made the POST it had been refused (403, then 200). Sanctum works the same way but says so; here nothing does. Fix: `Auth.token` refuses abilities the caller's own token lacks, a per-route ability (`access: Auth.ability("orders:write")` or alike), and a doc line                             | fixed  |
| A2  | P2  | Node, AWS | `Password` refuses more than 100,000 PBKDF2 iterations on every Platform, because production Workers refuses more. OWASP asks for 600,000 for PBKDF2-SHA256. Proven: `Password.hash(pw, { iterations: 600_000 })` fails on Bun, where WebCrypto does 600,000 in about 32 ms. Node and Lambda are held to the Workers number, and neither can use Argon2id, which Effect's `Password` has through `NodeCrypto.layerKdf`. The 100,000 default takes 5 to 7 ms. Fix with E2: per Platform cost, Argon2id on Node and AWS, PBKDF2 at the Workers limit on Cloudflare; the pepper matters most there | fixed  |
| A3  | P2  | all       | The scaffold's sign-in limiter has one bucket per email (5 in 15 minutes) and one per address (20). Anyone who knows an email can keep its owner out by sending five wrong passwords every 15 minutes, from any address. `forgotPassword` (3 per email) can be starved the same way. Fortify keys by email and address together. Fix: key the small bucket by email + address, keep a larger per-email bucket (say 50) against a spread-out guess                                                                                                                                               | fixed  |
| A4  | P2  | all       | A password reset leaves API tokens alive. `Auth.logoutAll` deletes sessions only (proven: a token still answers 200 after it), and the scaffold's `resetPassword` calls `logoutAll` and nothing else. Someone who took the account and minted a token keeps it after the owner resets. Fix: `resetPassword` also calls `Auth.revokeTokens`, or `logoutAll` takes `{ tokens: true }`                                                                                                                                                                                                             | fixed  |
| A5  | P2  | all       | The scaffold's verify-email token is bound to the user id only (`verifySubject`), for one day. Once an App lets a user change their email, a link sent to the old address verifies the new one. Laravel binds the link to `sha1(email)`. `resetPassword` also proves the mailbox but does not set `email_verified_at`. Fix: subject = id + a digest of the email, as `resetSubject` does with the password                                                                                                                                                                                      | fixed  |
| A6  | P3  | all       | TOTP is a bare verifier. A used code verifies again unless the caller passes `afterStep` (proven; Fortify blocks replay by default); `window` has no upper limit (1000 accepted, so every code of 8 hours); a code typed as "123 456" is invalid; a bad secret is a defect (500), not a failure. There are no recovery codes and `make:auth` has no second factor, so every App writes its own storage, replay guard, rate limit and recovery                                                                                                                                                   | open   |
| A7  | P3  | all       | `SignedToken` takes one secret: rotating `AUTH_SECRET` breaks every link already mailed (Crypt has `APP_PREVIOUS_KEYS`; Rails and Laravel rotate both). The secret is checked for 32 characters, not for randomness, and a short one is a defect on first use, not at start. `jti` is written and never used; single use is the caller's job and only the reset flow does it                                                                                                                                                                                                                    | open   |
| A8  | P3  | all       | The origin check also refuses requests that carry a bearer token (proven: 403 with `Origin: https://evil.test`). A token is not sent by the browser on its own, so there is nothing to forge; a browser client on another origin has to turn `csrf` off for the whole App. Sanctum skips the check for token requests. Goes with H12 (CORS)                                                                                                                                                                                                                                                     | open   |
| A9  | P3  | all       | The session cookie and the `oauth_<name>` cookie have no `__Host-` prefix, so a sibling subdomain can set them (session fixation is still blocked by rotation on login, but a planted session signs the victim in as the attacker). The default could be `__Host-session` when `secure` is on                                                                                                                                                                                                                                                                                                   | open   |
| A10 | P3  | all       | Tokens can only be revoked all at once (`revokeTokens`): no list, no revoke of one. `deleteExpiredSessions` leaves expired tokens in the table for good. Sanctum has `sanctum:prune-expired` and per-token delete                                                                                                                                                                                                                                                                                                                                                                               | open   |
| A11 | P3  | all       | The scaffold's sign-up says when an email is taken (`Conflict`, and the `checkSignUp` precheck), limited to 60 checks per address. That is a choice, but it is not written down, while `forgotPassword` takes care not to say. Two sign-ups for one email at once: the second is a unique violation that nothing maps (500). Fix: map `UniqueViolation` (D3) to `Conflict`; document the choice                                                                                                                                                                                                 | open   |
| A12 | P3  | all       | `forgotPassword` answers the same for a known and an unknown email but does more work for a known one (token, queue send), so the time differs. Sign-in was made equal with a dummy hash; this was not. Fix: dispatch after the response, or sign a dummy token                                                                                                                                                                                                                                                                                                                                 | open   |
| A13 | P3  | all       | Password text is used as typed. The same password in NFC and NFD does not match (proven; a phone and a laptop can differ). The 12 character minimum counts UTF-16 units, so 6 emoji pass. A stored hash in another format (bcrypt from an import, or empty) is a defect (500), with no way to verify and rehash old hashes. A bad `iterations` option throws at call time. Fix with E2: NFKC before hashing, PHC strings, a `verify` that fails instead of dying                                                                                                                                | open   |
| A14 | P3  | all       | OAuth: the three calls to the provider (token, profile, emails) have no timeout, so a slow provider holds the request until the Platform's limit. No `__Host-` prefix (A9). Facebook's Graph version is fixed at `v23.0` and will expire                                                                                                                                                                                                                                                                                                                                                        | open   |
| A15 | P3  | all       | Crypt: one bad entry in `APP_PREVIOUS_KEYS` kills every encrypt and decrypt, with a message that names `APP_KEY` (proven). `space key:generate` writes `.env` with the default file mode and only there; the deployed secret is rotated by hand and nothing checks that the two match. Decrypt tries every previous key with no key id, fine for a few keys                                                                                                                                                                                                                                     | open   |
| A16 | P3  | all       | The scaffold's mail links use `APP_URL`, which defaults to `http://localhost:3000`. Unset in production, every reset and verify link points at localhost and nothing warns. Fix: required outside dev                                                                                                                                                                                                                                                                                                                                                                                           | open   |
| A17 | P3  | all       | The base64url decoder takes non-canonical text (`AQIDBA` and `AQIDBB` decode the same), so a signed token has more than one valid spelling (proven). Harmless today because nothing stores or compares token text. Goes away with E1                                                                                                                                                                                                                                                                                                                                                            | open   |

Checked and fine: a session id is 32 random bytes and only its SHA-256 is stored; sign-in deletes the old
session and makes a new one (no fixation); sessions end after 7 idle days and 30 days at most; the cookie is
`HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`; a signed-out cookie, a malformed one and the session of a
deleted user all answer 401; tokens are stored hashed and can expire; the flow is the same on SQLite and
Postgres; Lambda carries `Set-Cookie` and the cookie header correctly. OAuth: state and PKCE (S256) in a
10 minute `HttpOnly` cookie, state compared in constant time, a fixed redirect URI, the provider's error text
not shown, and `emailVerified` taken from the provider (Google's flag, GitHub's primary verified email,
never Facebook); no `id_token` is used, so no nonce is needed. Signed tokens: HMAC-SHA256, constant-time
compare, purpose and expiry checked, a rotated secret refused. The reset link works once (its subject holds
a digest of the password hash), lasts an hour, and signs every other session out. Sign-in, sign-up and
forgot-password are rate limited by default, sign-in spends the same time for an unknown email and rehashes
an old cost. Crypt: AES-256-GCM through Effect's `Aead`, a fresh 12-byte nonce, `context` bound as
associated data, tampering and the wrong context refused, old keys still decrypt after `key:generate
--rotate`. The reset token is in the URL path; `referrer-policy: strict-origin-when-cross-origin` keeps it
from other sites.

Effect check for this step: E1 to E4 are confirmed. `encoding.ts` is `encoding/Base64Url` (strict, which
closes A17), `Mac.timingSafeEqual` and `SecureRandom`. `password.ts` is `crypto/Password`: PHC strings,
PBKDF2 or Argon2id, `needsRehash`, a failure instead of a defect on a malformed hash; spacefn would keep the
pepper, the length rules and a reader for its own old `pbkdf2-sha256$…` format (A2, A13). The HMAC of
`signed-token.ts` and `totp.ts` is `crypto/Mac`; `jose/Jwt` would also do for signed tokens but is more
than a mailed link needs, so the token format stays. Effect has no TOTP and no OAuth client, so `totp.ts`
(base32, the counter, the window) and `oauth.ts` stay spacefn's. `crypt.ts` already uses `crypto/Aead`.

How the P2s were fixed, and what changes for an App that upgrades. A1: `Auth.token` fails with `Forbidden`
when the request was signed in by a token that lacks an ability it asks for (its error type gained
`Forbidden`); routes already take `access: Auth.can(ability)`, and the guide now says `"authenticated"`
does not check abilities. A2: the default stays 100,000 on every Platform, so a hash still verifies after a
move to Cloudflare; Node and AWS can pass `RECOMMENDED_ITERATIONS` (600,000), which a Worker refuses with a
message that says why. Argon2id waits for E2. A3: the scaffold's sign-in counts 5 per email and address
together, 50 per email and 20 per address; forgot-password keeps 3 per email, because there the cost is the
owner's inbox. A4: `Auth.logoutAll(user, { tokens: true })` also revokes API tokens, and the scaffold's reset
passes it. A5: the scaffold's verification subject holds a digest of the email; links mailed before the
upgrade stop working (they last a day). A3 to A5 are in `make:auth`'s templates: an App scaffolded earlier
has to copy them.

### Open

| #   | Sev | Step | Finding                                                                                                                                                            | Status         |
| --- | --- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------- |
| O1  | P2  | 1    | The Worker's last-resort 500 (`cloudflare/worker.ts` fetch catch) has no security headers                                                                          | fixed with S10 |
| O2  | P2  | 9    | `infra/cloudflare.ts` spreads `app.variables` after the built-in bindings, so a variable named `KV`, `BLOB`, `SPACE_BUS` or `SPACE_RATE_LIMITER` shadows a binding | open           |
| O3  | P2  | 3    | C4 has no automated test: add a workerd + Postgres test                                                                                                            | open           |
| O4  | P2  | 3    | Per-statement connections are costly with the plain `postgres` driver on Workers: measure, and look at Hyperdrive                                                  | open           |
| O5  | P2  | 9    | A Stack-level `domain` with several Cloudflare Apps would collide (documented only)                                                                                | open           |

### Effect duplication candidates

Leads from the imports alone, to be confirmed or dismissed in the step named.

| #   | Step | spacefn                                                         | Effect module to weigh                                                                         |
| --- | ---- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| E1  | 4    | `auth/encoding.ts` (no imports)                                 | `effect/encoding` `Base64Url`, `Hex`                                                           |
| E2  | 4    | `auth/password.ts` (own KDF calls)                              | `effect/crypto` `Password`, `Kdf`                                                              |
| E3  | 4    | `auth/signed-token.ts` (own HMAC)                               | `effect/crypto` `Mac`, `effect/jose` `Jws`/`Jwt`                                               |
| E4  | 4    | `auth/totp.ts` (own HMAC)                                       | `effect/crypto` `Mac`                                                                          |
| E5  | 6    | `jobs/schedule.ts` `cronMatches` and cron parsing               | `effect` `Cron`                                                                                |
| E6  | 5    | `services/cache.ts`                                             | `effect` `Cache`, `persistence/PersistedCache`                                                 |
| E7  | 5    | `services/rate-limiter.ts` and the platforms' limiters          | `persistence/RateLimiter`                                                                      |
| E8  | 3    | `db/migrate.ts`                                                 | `sql/Migrator`                                                                                 |
| E9  | 3    | `db/model/`                                                     | `sql/SqlModel`, `SqlSchema`, `SqlResolver`                                                     |
| E10 | 8    | `observe/otlp.ts` (no imports)                                  | `observability/OtlpSerialization` and the Otlp exporters                                       |
| E11 | 1    | `node/queue.ts`, `node/kv.ts`, `node/scheduler.ts`              | `persistence/PersistedQueue`, `KeyValueStore`, `Cron` + `Schedule`                             |
| E12 | 2    | `http/static.ts`, cookies                                       | `http/HttpStaticServer`, `Etag`, `Cookies`                                                     |
| E13 | 7    | Datastar SSE framing                                            | `encoding/Sse`                                                                                 |
| E14 | 2    | `http/multipart.ts` (`request.formData()`, own limits)          | `http/Multipart`: streamed, `MaxParts`, `MaxFieldSize`, `MaxFileSize` (H5)                     |
| E15 | 2    | `forwardedAddress` and `trustProxy` in `http/app.ts`, `isHttps` | `HttpMiddleware.xForwardedHeaders`: address, host and protocol from trusted proxies only (S17) |
| E16 | 2    | no CORS helper                                                  | `HttpMiddleware.cors` behind a spacefn `cors()` (H12)                                          |
