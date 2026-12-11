# Plan: Bun on Laravel Cloud

Delivers ADRs 0001 to 0009. Each slice is one merge to `main` that leaves `pnpm check` and `pnpm test` green, made of commits that each take two to three minutes to review. Later slices build on earlier ones, in this order.

## 1. Split out `spacefn/cloudflare`

- Move `src/infra/*` (Alchemy, Stack, `infra/` loading, the Cloudflare deploy and dev), `src/cloudflare/*`, App.make and `uses`, Durable Objects, Workflows, Database sets, libSQL and D1 behind `spacefn/cloudflare` and its subpaths.
- `alchemy`, `@alchemy.run/*`, `@distilled.cloud/cloudflare`, `@effect/sql-libsql`, `sql-d1` and `sql-sqlite-do` become optional peers.
- Add a check that the default entry points don't import `spacefn/cloudflare`: a test over the built module graph.
- The `space` CLI finds the Platform from the project, and the Cloudflare commands load lazily from `spacefn/cloudflare`.
- `starter-cloudflare`, `services-cloudflare` and `mini-*` keep passing, on the moved imports.
- Bump Effect to 4.2.1.

## 2. Config and `.env` on Bun

- Resources are declared in `config/` (`Database.make`, `Queue.make`, `Bucket.make`, `Env.string`), with no `infra/` and no App.make on Bun.
- Load `.env`, then read Cloud's keys verbatim: `APP_KEY`, `APP_URL`, `APP_ENV`, `DATABASE_URL`, `DATABASE_URL_<NAME>`, `REDIS_URL`, `AWS_*`, `PORT`, `OTEL_*`. Missing required keys fail at boot, with one message listing all of them.
- `bun space key:generate` writes `APP_KEY`.
- `.env.example` comes from the declarations.

## 3. Postgres on Bun

- `@effect/sql-pg` on `DATABASE_URL`, with the Neon `-pooler` settings (no prepared-statement cache across connections). A second database goes on `DATABASE_URL_<NAME>`.
- `@effect/sql-pglite` when `DATABASE_URL` is unset.
- `bun space migrate` (the deploy command), plus `migrate:status` and `migrate:rollback`.
- The `PgClient` is the Native client, reached from the Database declaration.

## 4. Redis-backed Capabilities

- `BunRedis.layer` from `REDIS_URL`, with Effect's memory stores when it is unset.
- Kv and Cache on `Persistence`, RateLimiter on `effect/persistence/RateLimiter`.
- Lock on `Redis` (SET NX PX plus a compare-and-delete script), and Bus on `Redis` publish and subscribe.
- Maintenance mode state goes in Kv.
- Delete `src/bun/state.ts`, the libSQL State database.
- `Redis` and `BunRedis` are the Native clients.

## 5. Queue, the Worker and the schedule

- Queue on `PersistedQueue`'s Redis store, keeping delays, attempts, backoff, dead letters and Unique jobs (`deduplicate`).
- Failed jobs, Chains and batches go in Postgres tables, with `bun space queue:failed`, `queue:retry` and `queue:flush`.
- `bun space work` runs every consumer and the schedule, one Lock per tick, and shuts down cleanly on SIGTERM.
- `bun space schedule:run <name>` runs one scheduled task, for Cloud's scheduler.

## 6. HTTP serving on Laravel Cloud

- `bun space serve` runs on `BunHttpServer`, bound to `PORT` on `::`.
- Built-in `/up` that doesn't touch the database.
- Static assets come from the build output.
- `bun space build` produces the server bundle and assets.
- `space dev` runs web and the Worker in one process, on PGlite and memory, with `.env` optional.

## 7. Bucket on Bun

- Bun's `S3Client` on `AWS_BUCKET`, `AWS_ENDPOINT_URL`, `AWS_REGION`, `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` (Cloud's R2), with the local file system when they're unset.
- Signed URLs via spacefn's own route and `APP_KEY`, and direct uploads via S3 presigning.
- Reject or rename `.html` uploads, which Cloud deletes.
- Image variants are made with `sharp` and stored in the Bucket.
- The `S3Client` is the Native client.

## 8. Realtime on Bun

- Channels over `BunHttpServer`, SSE by default and WebSocket (`BunSocketServer`) opt-in, fanned out across replicas by `Redis` publish and subscribe.
- Clients reconnect and resume after a deploy's SIGTERM, and close streams cleanly on shutdown.
- Presence in Valkey hashes, kept alive by heartbeats.

## 9. Mail and inbound on Bun

- Mailer drivers for Resend (Cloud's email) and SES over `HttpClient`, and a log driver for dev.
- Inbox as a signed inbound webhook route.

## 10. Logs for Laravel Cloud

- A JSON logger to stdout, one object per line with `time`, `level` and `message`, plus the trace and span ids, the annotations and a pretty `Cause` with its stack.
- Request, Job and command failures logged at `error`.
- The `Otlp` export stays on `OTEL_EXPORTER_OTLP_ENDPOINT`.
- Observe on Bun is opt-in, served by the App with its store in Postgres.

## 11. `npm create spacefn` and the starter

- The scaffold asks Bun (Laravel Cloud, the default) or Cloudflare.
- The Bun template has `config/`, `console/`, `.env.example` and `bun.lock`, and no `infra/` and no Alchemy.
- Rename `starter-bun` to `starter`. Remove `services-bun` and the Docker Bun deploy.
- The README gives the Cloud settings: build `bun install && bun space build`, deploy `bun space migrate`, start `bun space serve`, worker `bun space work`, health check `/up`.

## 12. Docs and release

- Rewrite the docs site's Getting started and Deploy pages for Laravel Cloud, and move the Cloudflare pages under a Cloudflare section.
- Fix the glossary's Atomic write entry.
- Release a minor version, with the import moves listed in the changelog.

## Verification

- Every slice: `pnpm check` and `pnpm test`.
- Slices 3 to 5 also run their tests against real Postgres and Valkey (Docker in CI) as well as PGlite and memory.
- After slice 11: deploy `starter` to a Laravel Cloud environment and check `/up`, a migration, a queued Job through the Worker, an upload to the Bucket, a Channel over SSE and over WebSocket across two replicas and a redeploy, and an error showing in Cloud's Logs.
