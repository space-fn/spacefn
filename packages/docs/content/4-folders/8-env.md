---
title: .env
icon: key
---

# .env

`.env` files hold the values of the variables your app declares in [`infra/env.ts`](0-infra.md#envts). There is one file per place the app runs:

```txt
my-app/
├── .env.example       committed: every variable, with safe example values
├── .env               your machine: space dev, space migrate and console/
├── .env.staging       space deploy --stage staging
└── .env.prod          space deploy (the default stage, prod)
```

Say the todo app declares these:

```ts [infra/env.ts]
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

A variable with no value and no default stops the App as it starts, with an `ENV_INVALID` error that names it.

## Which file is read

- **`space dev`, `space migrate` and your console commands** read `.env`.
- **A deploy** reads only `.env.<stage>`: `.env.prod` by default, `.env.staging` with `--stage staging`. It never reads `.env`, so a value from your machine can't reach production.
- **The database commands** follow the same rule with `--stage`: `space migrate --stage prod` reads `.env.prod`, never `.env`.

Variables already set in the environment, as CI sets them, are passed on too, so CI needs no file at all.

## What to commit

Commit `.env.example` only. The new app's `.gitignore` keeps every other `.env` file out of git. A new teammate copies it and fills in their own values:

```bash
cp .env.example .env
```

## Variables spacefn reads

Besides your own, spacefn reads a few:

| Variable                                       | What it's for                                                                                       |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `DB_<NAME>_URL`, `DB_<NAME>_AUTH_TOKEN`        | a libSQL database: Turso, `sqld`, or a `file:`                                                      |
| `SPACE_STATE_URL`, `SPACE_STATE_AUTH_TOKEN`    | the state database on Bun                                                                           |
| `APP_KEY`, `APP_PREVIOUS_KEYS`                 | the key [Crypt](../6-guides/6-services.md#encryption) encrypts with; `space key:generate` writes it |
| `OTEL_EXPORTER_OTLP_ENDPOINT`, `_HEADERS`      | where traces, logs and metrics go                                                                   |
| `SPACE_OBSERVE_URL`                            | where an App that uses Observe reports, set by the Stack                                            |
| `PORT`, `HOST`, `SPACE_DATA_DIR`, `SPACE_ROLE` | the Bun server; see [Bun](../5-deployment/2-bun.md)                                                 |
| `SPACE_DEV_PORT`                               | `space dev --port` on Cloudflare; see [Cloudflare](../5-deployment/1-cloudflare.md)                 |
