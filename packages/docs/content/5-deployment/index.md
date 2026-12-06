---
icon: rocket
---

# Deployment

One command deploys the app to the Platform named in `infra/app.ts`. Nothing else is set up by hand: the databases, queues and buckets the Apps `use` are created by the same command.

## Your first deploy

<div class="steps">

1. **Check the setup.** `space check --stage prod` checks the tools the Platform needs, the config, and that every variable the Apps use is set for `prod`.
2. **Give production its values.** Write them in `.env.prod`, or set them in CI. See [`.env`](../4-folders/8-env.md).
3. **On Cloudflare, enable R2** on the account once. Every App gets an R2 bucket for `Blob`, so a deploy needs it.
4. **Deploy.** `space deploy` shows what it will create and asks before it does.

</div>

```bash
space deploy                    # stage prod
space deploy --stage staging    # another copy, with its own resources
space destroy --stage staging   # delete that copy, its data included (prod keeps its data)
```

`space deploy` generates `.space/` for production and runs `alchemy deploy infra/app.ts --stage <stage>`. On AWS it builds each App first, since a Lambda Function's code is uploaded as built. [Alchemy](https://alchemy.run) creates or updates what the Stack declares and shows you the plan to approve; `--yes` skips the question, for CI.

```mermaid
flowchart LR
  app["app/"] -->|space gen --prod| space[".space/"]
  space --> infra["infra/app.ts"]
  env[".env.stage"] --> infra
  infra -->|alchemy deploy| target["Worker, container or Function"]
```

## Stages

A stage is a separate copy of the app: its own Worker, container or Function, databases, queues and state. `prod` is the default. Use one per environment (`staging`, `prod`) or per pull request (`pr-42`), and `space destroy` the ones you're done with.

Each stage reads its variables from `.env.<stage>` and from the environment, never from `.env`. See [`.env`](../4-folders/8-env.md). A deploy stops before it changes anything when a variable an App needs is set in neither, and names it.

`space migrate`, `migrate:status`, `migrate:fresh` and `db:seed` take `--stage` too, and then read `.env.<stage>` instead of `.env`.

## Where it runs

| Platform                      | What a deploy creates                                                         |
| ----------------------------- | ----------------------------------------------------------------------------- |
| [Cloudflare](1-cloudflare.md) | A Worker per App, with D1, KV, R2, Queues, Durable Objects and Cron Triggers  |
| [Node](2-node.md)             | A Docker image per App, and a container running it with a volume for its data |
| [AWS](3-aws.md)               | A Lambda Function per App, with DynamoDB, S3, SQS and EventBridge             |

What the Stack creates from each App's Resources is in [Infrastructure](4-infrastructure.md). Deploying from GitHub, GitLab or Cloudflare's own builds is in [CI/CD](5-ci-cd.md).

## Health

Every App answers `GET /up` with 200 while it serves requests, for a load balancer or an uptime check. `GET /up?deep` also pings each database (`select 1`) and bucket the App started with, and answers 503 when one is down. Anyone can ask `/up`, so a deployed App answers `{ "status": "down" }` and names the Resource in its log (`Health: bucket:uploads is down`). Under `space dev` the answer has each one's status:

```json
{ "status": "down", "checks": { "database:main": "up", "bucket:uploads": "down" } }
```

No middleware runs around `/up`, so it needs no session. The pings run at most once every 5 seconds; requests in between get the last answer, so asking often doesn't load the databases. On Node, the Dockerfile's `HEALTHCHECK` asks `/up`, and Docker marks the container unhealthy while it doesn't answer; `space deploy` waits for that check, and fails when the new container doesn't pass it. Cloudflare and Lambda have no health checks of their own; point an uptime check at `/up?deep`.

## Telemetry

An App whose `uses` lists [Observe](../6-guides/10-observe.md) sends its traces, logs and metrics there; the Stack sets the URL. They also go over OTLP when `OTEL_EXPORTER_OTLP_ENDPOINT` is set (with `OTEL_EXPORTER_OTLP_HEADERS` for the key), to any OpenTelemetry backend. Requests and queries are traced already; add spans with `Effect.withSpan`. The service name is the app's name unless `OTEL_SERVICE_NAME` says otherwise. `telemetry(manifest)` in `app/entry.ts` turns it on.
