---
icon: cloud
---

# Laravel Cloud

A spacefn app on Bun deploys to [Laravel Cloud](https://cloud.laravel.com) from its Git repository. Cloud builds it, migrates it and runs it; Postgres, Redis and object storage are resources you attach in its dashboard, and each one sets the variables spacefn reads. There is no deploy command to run and no infrastructure file to keep.

## Your first deploy

<div class="steps">

1. **Push the app to GitHub, GitLab or Bitbucket**, with its `bun.lock`, so Cloud installs the versions you tested.
2. **Create an application** in Cloud from the repository.
3. **Attach a Postgres database** to its environment. It sets `DATABASE_URL`, which the `main` database reads.
4. **Set the commands** in the environment's settings:

| Setting        | Value                            |
| -------------- | -------------------------------- |
| Build command  | `bun install && bun space build` |
| Deploy command | `bun space migrate`              |
| Start command  | `bun space serve`                |
| Health check   | `/up`                            |

5. **Set the variables** of `.env.example` in the environment, and `APP_KEY` if the app uses [Crypt](../6-guides/6-services.md#encryption): `space key:generate --show` prints a new one. Never copy your `.env` there: production gets its own values.
6. **Deploy.** Cloud deploys on every push to the branch, or from its dashboard.

</div>

`space build` writes `dist/`: the server in `dist/server/index.js` and the client build in `dist/client/`. `space migrate` runs each database's pending migrations before the new release takes traffic, and `space serve` starts the server on the `PORT` Cloud gives it.

## What to attach

Each resource Cloud attaches sets variables, and spacefn reads them. Without one, the app falls back to something that needs no server, which is what you want locally and fine for a first deploy:

| Resource       | Variables it sets                                           | What spacefn runs on it                                               | Without it                       |
| -------------- | ----------------------------------------------------------- | --------------------------------------------------------------------- | -------------------------------- |
| Postgres       | `DATABASE_URL`                                              | the `main` database; `DATABASE_URL_<NAME>` for another                | PGlite, in the instance's disk   |
| Redis (Valkey) | `REDIS_URL`                                                 | the queues, `Kv`, `Cache`, `Lock`, rate limits, `Bus`                 | memory, in the one process       |
| Object storage | `AWS_BUCKET`, `AWS_ACCESS_KEY_ID`, `AWS_ENDPOINT_URL`, etc. | every `Bucket`, each under its own prefix; `AWS_URL` for a public one | a folder, in the instance's disk |

An instance's disk is gone after the next deploy, so attach Postgres before the app keeps anything that matters, and object storage before it takes uploads.

## Jobs and the schedule

Without Redis, `space serve` runs the Jobs and the schedule in its own process, since their queues and locks live in its memory. That keeps a first deploy to one process, but it means one replica only.

With Redis attached, `space serve` runs the Jobs and the schedule as child processes beside the web server, sharing the queues through Redis. To run them on their own instead, so a slow Job never shares a machine with requests:

1. Add a **worker** to the environment with the command `bun space work`. It runs the Jobs and the schedule, without HTTP.
2. Set `SPACE_ROLE=web` on the application, so its instances only serve requests.

Add replicas of either as you need them: each scheduled task runs once between them, through a lock in Redis.

## Health

Every app answers `GET /up` with 200 while it serves requests, which is Cloud's health check. `GET /up?deep` also pings each database (`select 1`) and bucket, and answers 503 when one is down. Anyone can ask `/up`, so a deployed app answers `{ "status": "down" }` and names the Resource in its log (`Health: bucket:uploads is down`). Under `space dev` the answer has each one's status:

```json
{ "status": "down", "checks": { "database:main": "up", "bucket:uploads": "down" } }
```

No middleware runs around `/up`, so it needs no session. The pings run at most once every 5 seconds; requests in between get the last answer, so asking often doesn't load the databases.

## Logs

The app logs one JSON object per line to stdout, which Cloud's Logs show and search. Each request, failed Job and error is a line, with its trace id. To send traces, logs and metrics to an OpenTelemetry backend too, set `OTEL_EXPORTER_OTLP_ENDPOINT` (and `OTEL_EXPORTER_OTLP_HEADERS` for its key); the service name is the app's name unless `OTEL_SERVICE_NAME` says otherwise. [Observe](../6-guides/10-observe.md) is spacefn's own dashboard of the same, when you'd rather keep them in your app.

## Stopping

On a deploy, Cloud sends the old instances `SIGTERM`. Requests in flight, the Job in hand and running scheduled tasks get 10 seconds to finish (`drainTimeout` in the [entry](../6-guides/1-entry.md)), then what still runs is interrupted, and a Job goes back on its queue for the next instance.

## Variables

Besides the app's own, from `config/`:

| Variable              | Default                     | What it does                                                     |
| --------------------- | --------------------------- | ---------------------------------------------------------------- |
| `PORT`, `HOST`        | `3000`, all (`::`)          | Where the web server listens; Cloud sets `PORT`                  |
| `DATABASE_URL`        | PGlite in the data dir      | The `main` database; `DATABASE_URL_<NAME>` for another           |
| `REDIS_URL`           | memory                      | Queues, `Kv`, `Cache`, `Lock`, rate limits and `Bus`             |
| `REDIS_PREFIX`        | `space:`                    | What each of those keys starts with; Cloud sets it               |
| `AWS_BUCKET`, `AWS_*` | a folder in the data dir    | Object storage for buckets; `AWS_URL` gives a bucket's `url`     |
| `SPACE_ROLE`          | unset: web, with the others | `web`, `work`, `jobs` or `schedule`: run one part per process    |
| `SPACE_DATA_DIR`      | `.space/data`               | Where PGlite, local buckets and libSQL files go without a server |

## Other hosts

Nothing above is particular to Cloud: any host that runs Bun runs the app the same way. Build it, migrate, then serve it:

```bash
bun install && bun space build
bun space migrate
bun space serve
```

On a VPS, run `space serve` under a process manager such as systemd, behind a reverse proxy that terminates HTTPS, and point the variables above at your own Postgres, Redis and S3-compatible storage. Set the [entry](../6-guides/1-entry.md)'s `trustProxy` to `1` behind the proxy, so rate limits see each visitor's address.
