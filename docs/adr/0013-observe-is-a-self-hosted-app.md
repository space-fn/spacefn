# Observe is a self-hosted App with a store per Platform

spacefn's dashboard for traces, exceptions, logs, metrics and Jobs is not a hosted service, as NestJS Observe and Laravel Nightwatch are. `Observe.make()` in `infra/` adds an **Observe** App to the user's own Stack, built with spacefn's own Pages, Queries and Models, and every App reports to it over standard OTLP, so any OTLP source can report too and an App can send the same data to another vendor as well.

Telemetry goes to the store each Platform has: Basin (Pipelines into Iceberg on R2, read with Basin SQL) on Cloudflare, ClickHouse on Node, Bun and AWS (`ClickHouse.make()`, a Docker container by default or a `url`), and an embedded SQLite file in `space dev`. The dashboard reads through a **Telemetry store** Capability, never raw SQL, so each store speaks its own query language. Those stores only append, so what changes (an **Exception group**'s status and counts) lives in an ordinary Database Resource the Observe App owns, which also keeps exceptions live while Basin flushes in batches.

## Considered options

- A hosted spacefn service: rejected; spacefn deploys anywhere Alchemy does and runs no service of its own.
- A dashboard mounted inside each App: rejected; a project with several Apps needs one place, and the dashboard's load stays off the Apps.
- One Database Resource for everything: rejected; D1 holds 10 GB and row stores scan traces slowly, so it is kept only for state.
