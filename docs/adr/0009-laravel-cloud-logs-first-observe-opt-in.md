# Laravel Cloud's Logs first, Observe opt-in

Laravel Cloud's Logs and Metrics work for any runtime, but its Issues (exceptions) tab and Nightwatch support only Laravel PHP, and Cloud does not ingest OpenTelemetry. On **Bun**, spacefn therefore writes Effect's logs to stdout as one JSON object per line, with the `time`, `level` and `message` keys Cloud's Logs tab reads, plus the trace and span ids, the log annotations and, for a failure, the pretty `Cause` with its stack. Every request, Job and command failure is logged that way at `error`, so Cloud's Logs filtered to errors is the exceptions view. Cloud's Metrics already cover requests, CPU, memory, the database and Valkey. Traces stay Effect's own `Otlp` export, switched on by `OTEL_EXPORTER_OTLP_ENDPOINT` to any OTLP backend. **Observe** becomes opt-in on **Bun**, for teams that want traces without a vendor.

## Considered options

- Observe on by default: rejected, as it duplicates what Cloud shows and puts telemetry writes on the App's own Postgres.
- Nightwatch's ingest: rejected, as its agent is PHP and its protocol isn't public.

## Consequences

- When Cloud starts ingesting OTLP or opens Issues to other runtimes, only the defaults change: the logs and the `Otlp` export are already standard.
