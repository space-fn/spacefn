# Cloudflare and Bun are the only Platforms

Spacefn ran on three Platforms (Cloudflare Workers, a Node server in Docker, AWS Lambda), and every Capability needed a version for each, with bugs specific to each. Making the framework solid matters more than reaching more hosts. So there are two Platforms. **Cloudflare** is the main one. **Bun** is a server in Docker for local development, self-hosting and hobby projects, down to a Raspberry Pi in a home lab. This replaces the reach of ADR 0012.

- **The AWS Lambda Platform is removed**, with its DynamoDB Kv, SQS Queue, SES receipt rules and Lambda build. AWS services stay usable as plain HTTP providers: the SES Mailer works on either Platform. S3 Buckets on Bun are left out for now, since Blob on the `/data` volume covers hobby use.
- **The Node Platform becomes the Bun Platform** (`spacefn/bun`), and Bun is its only runtime. The CLI and its Vite tooling still run on Node: that is tooling, not a Platform.
- **Bun's Capabilities stay on the State database.** Kv, Queue, Lock, RateLimiter, Bus and Presence are tables in one libSQL database, as before, not a container each (Valkey, a broker). That stays one SQLite file, which a Pi can run, and it is already tested.
- **Alchemy deploys Bun, and there is no compose file.** Alchemy's Docker provider targets a Docker context, which can be `ssh://` to another machine, and builds images for a `platform` such as `linux/arm64`. The Platform takes `context` and `platform` options. A second, hand-maintained deploy path would drift from `infra/`.
- **Each App is one container with embedded libSQL files.** sqld joins only when an App runs as more than one container, or on request.
- **Observe's Telemetry store on Bun is SQLite by default.** ClickHouse wants more memory than a small host has, so it is an opt-in container.
- **Postgres stays, as a `url` only.** No Platform creates Neon projects. On Cloudflare the `postgres` driver always goes through a Hyperdrive connection made from that URL, since a Worker can't keep a pool, so any Postgres (Neon, Supabase, one's own) gets pooled. Neon itself is a raw Alchemy resource an App can `bind`.
- **HTTPS is an opt-in Caddy container.** Ports are published on `127.0.0.1` by default, so nothing is exposed by accident.
- **Every image runs on arm64,** and CI builds the starter for `linux/arm64` to keep it that way.

## Considered options

- Keeping AWS Lambda: rejected. It was the costliest Platform to keep in step, and Cloudflare covers serverless hosting.
- Compose generated from `infra/`, or compose as well as Alchemy: rejected, since Alchemy already reaches a remote Docker host and one deploy path is enough.
