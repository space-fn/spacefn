---
icon: rocket
---

# Deployment

A spacefn app is a Bun server: build it, run its migrations, start it. [Laravel Cloud](1-laravel-cloud.md) does all three from your Git repository, and gives the app Postgres, Redis and object storage by setting the variables spacefn reads. Any other host that runs Bun works the same way.

```bash
bun space build     # dist/server and dist/client
bun space migrate   # each database's pending migrations
bun space serve     # the server on $PORT, with Jobs and the schedule
bun space work      # Jobs and the schedule alone, for a worker process
```

## Where it runs

| Target                                            | How it deploys                                                                   |
| ------------------------------------------------- | -------------------------------------------------------------------------------- |
| [Laravel Cloud](1-laravel-cloud.md)               | From Git, with the commands above; Postgres, Redis and object storage attached   |
| Any Bun host                                      | The same commands, under a process manager, with your own Postgres and Redis     |
| [Cloudflare Workers](../8-cloudflare/1-deploy.md) | `space deploy`, through Alchemy, from `infra/app.ts`: an app made for Cloudflare |

An app is made for one or the other when it is created: `bun create spacefn` asks. A Cloudflare app declares its Resources in `infra/` and deploys with `space deploy`; see [Cloudflare](../8-cloudflare/index.md).

## Production values

Deployed, the app reads its variables from the environment, never from `.env`. Set each one that `.env.example` lists on the host, and `APP_KEY` if the app uses [Crypt](../6-guides/6-services.md#encryption). A missing or invalid one stops the app as it starts, with an `ENV_INVALID` error naming it. See [`.env`](../4-folders/8-env.md).

## Health

Every app answers `GET /up` with 200 while it serves requests, for a load balancer or an uptime check. `GET /up?deep` also pings each database and bucket, and answers 503 when one is down. See [Laravel Cloud](1-laravel-cloud.md#health).

## Telemetry

Logs go to stdout, one JSON object per line. Traces, logs and metrics also go over OTLP when `OTEL_EXPORTER_OTLP_ENDPOINT` is set (with `OTEL_EXPORTER_OTLP_HEADERS` for the key), to any OpenTelemetry backend. Requests and queries are traced already; add spans with `Effect.withSpan`. The service name is the app's name unless `OTEL_SERVICE_NAME` says otherwise. [Observe](../6-guides/10-observe.md) is the opt-in dashboard of the same, inside your app.
