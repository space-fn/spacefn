# Observe ships in spacefn and reports over OTLP JSON

ADR 0013 made **Observe** an App of the user's own Stack. This records how phase 9 built it.

- **One value, two roles.** `Observe.make()` returns a Resource of kind `observe` that is also an App named `observe`. An App reports to it when its `uses` lists it; the Stack runs it when `apps` lists it. Observe's App does not count when codegen decides whether a Stack has one App, so `app/` and `.space/` stay where they were.
- **Its code is spacefn's.** The routes, Pages, Queries and middleware live in `spacefn/observe/` and codegen reads that folder as the App's folder, writing `.space/observe/`. Its code cannot use `#space/*`, so its links are plain paths and its Database class is written by hand.
- **Its entry.** With `token`, codegen writes the entry, `.space/observe/observe.ts`, from the options. With `access`, Observe needs the App's `Auth`, so the user writes `app/observe/entry.ts` and lists what Auth needs in `Observe.make({ uses })`; codegen refuses an `access` without that file. `infra/app.ts` and `entry.ts` stay the user's, as ADR 0001 has it.
- **Its Database.** Observe owns a Database `observe` (binding `DB_OBSERVE`, D1 on Cloudflare, libSQL elsewhere). It holds the Exception groups and the hourly rollups on every Platform, and in `space dev` the raw spans, logs and metrics too, which makes it the SQLite Telemetry store.
- **Which store.** `space dev` always uses SQLite, unsampled. A deploy uses Basin on Cloudflare and ClickHouse elsewhere; `Observe.make({ store: ClickHouse.make("telemetry") })` picks one, and Node gets a `ClickHouse.make("observe")` container by default. `OBSERVE_STORE` overrides it.
- **The wire.** Observe accepts OTLP/HTTP JSON on `/v1/traces`, `/v1/logs` and `/v1/metrics`, with the App's `OBSERVE_TOKEN` as a Bearer token. Protobuf gets a 415, since Effect's exporters send JSON and decoding protobuf would add a dependency. The Stack passes each App that uses Observe its URL as `SPACE_OBSERVE_URL`.
- **Another vendor as well.** `telemetry(manifest)` keeps one exporter per signal and sends each export to Observe and, when `OTEL_EXPORTER_OTLP_ENDPOINT` is set, to that endpoint too, so traces are not split across two tracers.
- **Sampling.** Observe samples on arrival, a batch at a time: it keeps a trace with an error or a root span of 1 second or more, and keeps the rest when a hash of the trace id falls under `sample`. A trace whose error comes in a later batch can lose its earlier spans.
- **Rollups and retention.** Each batch adds hourly rows per App and span name (count, errors, a duration histogram) to Observe's Database, so the Overview reads percentiles the same way on every store. Raw data expires by a ClickHouse TTL, a Basin snapshot expiry or an hourly delete on SQLite; rollups by the same hourly delete.
- **Exception groups.** The fingerprint is a hash of the App, the error's type and its top stack frame without line and column, or of the message with digits removed when there is no stack.
- **Access.** With `token`, the dashboard asks for the token once and keeps it in an `httpOnly` cookie. With `access`, Observe's Queries and Pages ask `access(user)` of the signed-in user.
- **Browser exceptions.** A Page of an App that uses Observe reports `error` and `unhandledrejection` to its own App at `POST /_space/client-errors`, at most 10 a page load. The App forwards each, with its token, to `POST /v1/client` on Observe, the `client` Endpoint. A browser can't keep a secret, so it never holds the token, and Observe never takes reports from just any origin.

## Considered options

- A user-owned Observe folder made by `space make:observe`: rejected, as every project would carry a copy of the dashboard to upgrade by hand.
- Protobuf as well as JSON: left for later; any OTLP SDK can send JSON.
- Two tracers for Observe and another vendor: rejected, as their span ids would differ and links between them would break.
