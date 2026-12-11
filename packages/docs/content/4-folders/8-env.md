---
title: .env
icon: key
---

# .env

`.env` holds the values of the variables your app declares in [`config/env.ts`](0-config.md#envts), and of the ones spacefn reads, on your machine:

```txt
my-app/
├── .env.example       committed: every variable, with safe example values
└── .env               your machine: space dev, space serve, space migrate and console/
```

Say the todo app declares these:

```ts [config/env.ts]
import { Env } from "spacefn";

export const Greeting = Env.string("GREETING", { default: "Hello" });
export const AppUrl = Env.url("APP_URL");
export const ResendKey = Env.secret("RESEND_API_KEY");
```

Then `.env` gives each a value on your machine. `GREETING` has a default, so it can be left out:

```sh [.env]
APP_URL=http://localhost:5173
RESEND_API_KEY=re_test_123
```

`space dev` serves `http://localhost:5173`, and warns when an `APP_URL` in `.env` points elsewhere, as links in mail would then go nowhere.

A variable with no value and no default stops the app as it starts, with an `ENV_INVALID` error that names it.

## Deployed

Deployed, the values come from the environment: set them in [Laravel Cloud](../5-deployment/1-laravel-cloud.md)'s environment settings, or your host's. Variables already in the environment win over `.env`, so a host needs no file at all. Never deploy your `.env`: production gets its own values, and its own `APP_KEY`.

## `.env.example`

`space gen` (and so `space dev`) rewrites `.env.example` from what `config/` declares, with each variable's default, and empty for one that is required or secret. Commit it: with the [variables spacefn reads](#variables-spacefn-reads) for what you attach, it is the list of what a deploy needs. The new app's `.gitignore` keeps `.env` out of git. A new teammate copies it and fills in their own values:

```bash
cp .env.example .env
space key:generate
```

## Variables spacefn reads

Besides your own, spacefn reads these. Each one left unset falls back to something that needs no server:

| Variable                                                                                     | What it's for                                                                                                              |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`, `DATABASE_URL_<NAME>`                                                        | Postgres for the `main` database, and for another; PGlite in `.space/data` without                                         |
| `DB_<NAME>_URL`, `DB_<NAME>_AUTH_TOKEN`                                                      | a SQLite database through libSQL: Turso, `sqld`, or a `file:`                                                              |
| `REDIS_URL`                                                                                  | queues, `Kv`, `Cache`, `Lock`, rate limits and `Bus`; memory without                                                       |
| `REDIS_PREFIX`                                                                               | what each key spacefn writes to Redis starts with; `space:` without                                                        |
| `AWS_BUCKET`, `AWS_REGION`, `AWS_ENDPOINT_URL`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | object storage for buckets; a folder without                                                                               |
| `AWS_URL`                                                                                    | a public bucket's URL, for `Bucket.url`                                                                                    |
| `APP_KEY`, `APP_PREVIOUS_KEYS`                                                               | the key [Crypt](../6-guides/6-services.md#encryption) encrypts with; `space key:generate` writes it                        |
| `APP_URL`                                                                                    | the app's address, for links in mail                                                                                       |
| `OTEL_EXPORTER_OTLP_ENDPOINT`, `_HEADERS`                                                    | where traces, logs and metrics go; `OTEL_SERVICE_NAME` names the service                                                   |
| `SPACE_OBSERVE_URL`                                                                          | where the app reports when it uses [Observe](../6-guides/10-observe.md)                                                    |
| `PORT`, `HOST`                                                                               | where `space serve` listens: `3000` on every address by default                                                            |
| `SPACE_ROLE`                                                                                 | `web`, `work`, `jobs` or `schedule`; see [Jobs and the schedule](../5-deployment/1-laravel-cloud.md#jobs-and-the-schedule) |
| `SPACE_DATA_DIR`                                                                             | where the fallbacks keep their files: `.space/data` by default                                                             |

An app made for [Cloudflare](../8-cloudflare/index.md) reads `.env.<stage>` for each deploy stage instead; see [Stages](../8-cloudflare/index.md#stages).
