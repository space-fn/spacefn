# Effect integrations first, the platform hidden, the Native client exposed

An App writes against one spacefn API per Capability, as it does with the ORM. Behind that API, spacefn uses an official Effect integration wherever one exists, and calls the platform's own API itself only where none does, so that the platform's specifics stay inside spacefn. spacefn can't wrap everything a platform offers, so each Capability also exposes its **Native client** as an Effect service. That is an explicit opt-out of portability, as a raw Alchemy resource is on **Cloudflare**.

| Capability                                                          | Bun backend                                                                             | Official Effect? |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ---------------- |
| HTTP server, WebSocket                                              | `@effect/platform-bun` `BunHttpServer`, `BunSocketServer` (`Bun.serve`)                 | yes              |
| HttpClient                                                          | `@effect/platform-bun` `BunHttpClient`                                                  | yes              |
| Database (Postgres)                                                 | `@effect/sql-pg`, which speaks the wire protocol over `node:net`/`tls` and runs on Bun  | yes              |
| Database (dev and tests)                                            | `@effect/sql-pglite`                                                                    | yes              |
| Redis (under Kv, Cache, Lock, RateLimitStore, Queue, Bus, Presence) | `effect/persistence/Redis` from `@effect/platform-bun` `BunRedis` (Bun's `RedisClient`) | yes              |
| Queue                                                               | spacefn's own store on `Redis` (`PersistedQueue` owns retries that Jobs already do)     | no, built on yes |
| RateLimitStore                                                      | `effect/persistence/RateLimitStore`, Redis store                                        | yes              |
| Kv, Cache                                                           | `effect/persistence/Persistence`, Redis backing                                         | yes              |
| Lock, Bus, Presence                                                 | spacefn's own code on `Redis`                                                           | no, built on yes |
| Telemetry export                                                    | `effect/observability` `Otlp`                                                           | yes              |
| Hashing, signing, encryption                                        | `effect/crypto`                                                                         | yes              |
| Bucket (R2, S3)                                                     | Bun's `S3Client`, wrapped by spacefn                                                    | no               |
| Mailer (Resend, SES)                                                | HTTP calls through `HttpClient`, written by spacefn                                     | no               |
| Images                                                              | `sharp`, wrapped by spacefn                                                             | no               |

## Consequences

- `Bun.SQL` is not used: `@effect/sql-pg` is the official path, and it brings `Reactivity`, migrations and the same `SqlClient` the ORM already runs on.
- A **Native client** is reached through the Capability's declaration, never through a global: the database's `SqlClient` and `PgClient`, the `Redis` service and `BunRedis` (Bun's `RedisClient`), and a Bucket's `S3Client`. A **Native client** call is not portable to **Cloudflare**, and its type says so.
- When Effect ships an integration later (S3, mail), spacefn moves to it without changing the App-facing API.
- Effect's `workflow` and `cluster` modules, with SQL storage, are the candidate for Workflows on **Bun** later. That is not part of this overhaul.
