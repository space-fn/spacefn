# Plan: Bun on Laravel Cloud

## Context

- Goal: `spacefn` runs on Bun and deploys to Laravel Cloud by default, and everything Cloudflare moves behind `spacefn/cloudflare` (ADR 0001).
- Settled: Postgres (ADR 0002), Capabilities on Effect's Redis (ADR 0003), the Worker (ADR 0004), Channels over Valkey with SSE by default (ADR 0005), Resources in `config/` read from Cloud's `.env` keys (ADR 0006), Effect integrations first with **Native clients** exposed (ADR 0007), declared names (ADR 0008), Cloud's Logs first (ADR 0009). Terms are in `GLOSSARY.md`.
- Constraints: Cloud's ingress is a proxy on 8080 forwarding to `PORT`; the file system is per replica and ephemeral; deploys send SIGTERM; WebSocket passthrough is undocumented.
- Steps in one wave touch different files. A Bun step reads its env through Effect `Config` and doesn't wait for step 2, and `src/bun/app.ts` layer wiring conflicts are fixed when the wave merges.
- Every step ends with `pnpm check` and `pnpm test` green. Commits follow AGENTS.md.

## Wave 1

### 1. Split out `spacefn/cloudflare`

Status: done (86c39b50). Area: package exports and dependencies, the Cloudflare apps' imports. Done when `spacefn` installs no Alchemy, and the Cloudflare examples pass on the new imports.

- `spacefn/cloudflare` exports the Stack, `variables` and their types beside `Cloudflare`. The Cloudflare examples, the site and the Cloudflare template import them from there.
- `alchemy` becomes an optional peer, like `@alchemy.run/*` and `@distilled.cloud/cloudflare`, and a test keeps every Cloudflare deploy package out of `dependencies`.
- The existing boundaries test already keeps the core, the CLI and `spacefn/vite` from importing Alchemy or `src/cloudflare`.
- Bump Effect to 4.2.1.
- Moved to later steps: `spacefn/infra`, the Docker Bun Platform, and App.make and `uses` in the root entry stay until step 11, because five Bun examples still deploy through them. libSQL and its packages go in steps 3 and 4, which replace `src/bun/db.ts` and `src/bun/state.ts`.

## Wave 2 (parallel)

### 2. Config and `.env` on Bun

Status: done (2ba2f7c7). Area: `src/env.ts`, `src/app-layer.ts`, `src/infra/load-infra.ts`, `src/bun/serve.ts`. Done when a Bun App boots from `config/` and `.env` and names every missing key at once.

- Resources are declared in `config/` (`Database.make`, `Queue.make`, `Bucket.make`, `Env.string`), with no `infra/` and no App.make on Bun.
- Load `.env`, then read Cloud's keys verbatim: `APP_KEY`, `APP_URL`, `APP_ENV`, `DATABASE_URL`, `DATABASE_URL_<NAME>`, `REDIS_URL`, `AWS_*`, `PORT`, `OTEL_*`. Missing required keys fail at boot, with one message listing all of them.
- `bun space key:generate` writes `APP_KEY` (it already did).
- `.env.example` comes from the declarations.

### 3. Postgres on Bun

Status: done (8af09b57). Area: `src/db/postgres.ts`, `src/db/pglite.ts`, `src/bun/db.ts`, `src/infra/db.ts`. Done when the tests pass on PGlite and on a real Postgres (checked on Postgres 17 with `SPACE_TEST_PG_URL`).

- A Postgres database on Bun opens at `DATABASE_URL` (`main`) or `DATABASE_URL_<NAME>`, through `@effect/sql-pg`, in the app and in `space migrate`. Without the key it opens pglite in `<SPACE_DATA_DIR>/<name>`.
- Neon's `-pooler` host gets no named prepared statements.
- `space migrate`, `migrate:status` and `migrate:fresh` already existed. `migrate:rollback` is dropped: migrations are forward-only, with no down steps.
- Moved: the database's Native client goes to step 4, which sets the Native client's shape. libSQL on Bun and `Database.make`'s Bun default stay until step 11, because the Bun examples still declare `driver: "libsql"`.
- For step 5: pglite is one process. `space dev` must not open the same pglite folder from a web and a worker process at once.

### 10. Logs for Laravel Cloud

Status: done (5c9a1dfa). Area: `src/logs.ts`, `src/bun/{app,serve}.ts`, `src/console.ts`. Done when failures show up as one JSON line each with the stack.

- A JSON logger to stdout, one object per line with `time`, `level` and `message`, plus the trace and span ids, the annotations and a pretty `Cause` with its stack.
- Request, Job and command failures logged at `error`.
- The `Otlp` export stays on `OTEL_EXPORTER_OTLP_ENDPOINT`.
- Moved: Observe on Bun goes to step 13, since it needed step 3's Postgres.

## Wave 3 (parallel)

### 4. Redis-backed Capabilities

Status: done (861d7ba0). Area: `src/bun/{kv,lock,rate-limiter,bus,redis}.ts`. Done when each Capability's tests pass on memory and on a real Valkey (checked on Valkey 8 with `SPACE_TEST_REDIS_URL`).

- `src/bun/redis.ts` picks the state from `REDIS_URL`: `BunRedis` under Bun (`NodeRedis` under node, for tests), or memory when it is unset. Keys are prefixed with `space:`.
- Kv uses Redis commands directly, not `Persistence`, since it stores plain strings with a TTL. Cache and maintenance mode get Redis through Kv.
- RateLimiter is a Lua fixed window (INCR, then PEXPIRE on the first hit). Lock is SET NX PX plus a compare-and-delete script.
- Bus is Redis publish and subscribe, with one subscription per topic per process that resubscribes when it drops. Presence is a Valkey hash kept alive by heartbeats, so step 8 only has to add the transport.
- `serve` warns when it splits into web, jobs and schedule processes without `REDIS_URL`, since each process then has its own memory.
- `Redis` is the Native client.
- Moved: deleting `src/bun/state.ts` goes to step 11, since Queue, failed jobs and the scheduler still use it until step 5. The database's Native client goes to step 5.

### 6. HTTP serving on Laravel Cloud

Status: done (1fb5049c). Area: `src/bun/{serve,http,static}.ts`, build and dev commands. Done when `bun space serve` answers `/up` on `PORT` and `space dev` runs web and the Worker in one process.

- `bun space serve` runs on `BunHttpServer`, bound to `PORT` on `::`.
- Built-in `/up` that doesn't touch the database.
- Static assets come from the build output.
- `bun space build` produces the server bundle and assets.
- `space dev` runs web and the Worker in one process, on PGlite and memory, with `.env` optional.
- Done: servers listen on `::` (IPv4 clients unwrapped from `::ffff:`), and `space serve` runs the build on `PORT`. `/up`, static files, `space build` and `space dev` already worked.
- Moved: `BunHttpServer` goes to step 8, since WebSocket Channels upgrade through `Bun.serve` itself. Making the "is listening" line JSON and quieting `/up`'s response log goes to step 12.

### 7. Bucket on Bun

Status: done (a3e93c3f). Area: `src/bun/blob.ts`, storage URLs, images. Done when upload, signed URL, presign and variants pass on the file system and on S3.

- Bun's `S3Client` on `AWS_BUCKET`, `AWS_ENDPOINT_URL`, `AWS_REGION`, `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` (Cloud's R2), with the local file system when they're unset.
- Signed URLs via spacefn's own route and `APP_KEY`, and direct uploads via S3 presigning.
- Reject or rename `.html` uploads, which Cloud deletes.
- Image variants are made with `sharp` and stored in the Bucket.
- The `S3Client` is the Native client.
- Done: every bucket is a `<name>/` folder of `AWS_BUCKET` (Blob under `_blob/`); `.html` attachments are stored under a key ending in `_`; signed URLs redirect to a short-lived S3 link. Checked on RustFS with `SPACE_TEST_S3_URL`.

## Wave 4 (parallel)

### 5. Queue, the Worker and the schedule

Status: done (c29fd708, 4026daa5, 30aba31a, 4eb2d7fd). Area: `src/bun/{queue,scheduler,failed-jobs}.ts`, `src/jobs`, work and queue commands. Done when a Job goes through `bun space work`, fails into Postgres and retries.

- Queue on `PersistedQueue`'s Redis store, keeping delays, attempts, backoff, dead letters and Unique jobs (`deduplicate`).
- Failed jobs, Chains and batches go in Postgres tables, with `bun space queue:failed`, `queue:retry` and `queue:flush`.
- `bun space work` runs every consumer and the schedule, one Lock per tick, and shuts down cleanly on SIGTERM.
- `bun space schedule:run <name>` runs one scheduled task, for Cloud's scheduler.
- The database's Native client (`SqlClient`, and `PgClient` on Postgres), reached from its declaration, in `src/db/database.ts` (moved from step 4).
- Done, with changes: the Queue runs on spacefn's own Redis store (`src/bun/queue-store.ts`), since `PersistedQueue`'s take owns retries and dead letters that spacefn's Jobs already handle. Failed Jobs go in Postgres when `DATABASE_URL` is set, and otherwise stay in the store's failed queues. The commands keep their `jobs:failed`, `jobs:retry` and `jobs:forget` names. Batches were dropped: there are none, and Chains travel in the Job's envelope. `src/bun/state.ts` was deleted here, not in step 11. `space serve` without `REDIS_URL` runs the jobs and the schedule in-process. Added the `work` role and `bun space work`, and `schedule:run` takes a task's name or number. The databases' `native` and `nativePg` give the Native clients.

### 8. Realtime on Bun

Status: done (8c1e798b). Area: `src/realtime`, Bun Channel transport. Done when a Channel message reaches clients connected to two processes.

- Channels over `BunHttpServer`, SSE by default and WebSocket (`BunSocketServer`) opt-in, fanned out across replicas by `Redis` publish and subscribe.
- Clients reconnect and resume after a deploy's SIGTERM, and close streams cleanly on shutdown.
- Done: Channels already ran over the Bus, which is Redis pub/sub with `REDIS_URL`. SIGTERM now ends every Channel stream at once (a WebSocket closes with 1012), and Effect clients resubscribe and get `Reconnected`. Tested with two web processes sharing Redis.

### 9. Mail and inbound on Bun

Status: done (0b0c0b33, 8d681401, 75430331). Area: `src/services` mail drivers, inbound route. Done when a mail goes out through each driver in tests and the Inbox route verifies signatures.

- Mailer drivers for Resend (Cloud's email) and SES over `HttpClient`, and a log driver for dev.
- Inbox as a signed inbound webhook route.
- Done: Resend, SES and SMTP drivers were already there. A deployed Bun App now takes inbound mail at `POST /_space/inbox`, signed the Standard Webhooks way with `INBOX_SECRET`, and refuses a bad signature with 401.

### 13. Observe on Bun

Status: done (a758d7ef, 5b3f58f8 and the commits after). Area: `src/observe`, its Bun store. Done when an opt-in App serves Observe and its traces and logs land in Postgres (PGlite locally).

- Observe on Bun is opt-in, served by the App with its store in Postgres.
- Done: `Observe.make` in `config/` adds the Observe App, built with `--app observe` and deployed as a second Cloud application. Its migrations carry a Postgres form, and its upserts, bucket merge and search speak both dialects. Its Database is Postgres at `DATABASE_URL_OBSERVE`, PGlite without one. PGlite is left out of the server bundle, since it reads its wasm beside its own module. Tested by booting the built Observe on PGlite and reading a trace back from its Requests screen.

## Wave 5

### 11. `npm create spacefn` and the starter

Status: done (5c4ad34e). Area: `packages/create-spacefn`, `examples/`. Done when `npm create spacefn` makes a Bun app that passes `pnpm check` and `pnpm test`.

- `space check` stops assuming `infra/` and Alchemy for a project that only has `config/`.
- Delete `src/bun/state.ts`, the libSQL State database, once step 5 has moved Queue, failed jobs and the scheduler off it (moved from step 4).
- The scaffold asks Bun (Laravel Cloud, the default) or Cloudflare.
- The Bun template has `config/`, `console/`, `.env.example` and `bun.lock`, and no `infra/` and no Alchemy.
- Rename `starter-bun` to `starter`. Remove `services-bun` and the Docker Bun deploy.
- Move `lightningcss`, `tailwind`, `mini-saas` and `mini-shopify` to the Bun shape, then remove `spacefn/infra`, `src/infra/bun.ts`, and App.make and `uses` from the root entry (they stay in `spacefn/cloudflare`).
- The README gives the Cloud settings: build `bun install && bun space build`, deploy `bun space migrate`, start `bun space serve`, worker `bun space work`, health check `/up`.
- Done, with changes: `services-bun` stays, moved to `config/`, since spacefn's dev, build and console tests run it. The Docker Bun deploy is gone. mini-saas's admin App is merged in under `/admin`, and its locale App is dropped. `ClickHouse.make` now takes a required `url` (an Env), since nothing provisions one. App, its `uses` and the Stack come from `spacefn/cloudflare`. The `make:*` generators write to `config/`, or to `infra/` when a project has `infra/app.ts`.

## Wave 6

### 12. Docs and release

Status: done (fab959d3 and the docs commits around it, a08575b3, the 0.21.0 release). Area: `packages/docs`, `site/`, glossary, release. Done when `pnpm check` and `pnpm test` pass on the whole repo, the docs build, and the release is published.

- Rewrite the docs site's Getting started and Deploy pages for Laravel Cloud, and move the Cloudflare pages under a Cloudflare section.
- Fix the glossary's Atomic write entry.
- Release a minor version, with the import moves listed in the changelog.

## Final check

- Every slice: `pnpm check` and `pnpm test`.
- Slices 3 to 5 also run their tests against real Postgres and Valkey (Docker in CI) as well as PGlite and memory.
- After slice 11: deploy `starter` to a Laravel Cloud environment and check `/up`, a migration, a queued Job through the Worker, an upload to the Bucket, a Channel over SSE and over WebSocket across two replicas and a redeploy, and an error showing in Cloud's Logs.

Landing: merge
