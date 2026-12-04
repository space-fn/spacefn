---
icon: brand-cloudflare
---

# Cloudflare

On Cloudflare, each App is a Worker: it serves the pages and routes, runs its Jobs and its schedule. The client build is served as static assets in front of it.

```sh
space deploy
```

The first deploy asks you to sign in to Cloudflare in the browser. In CI, set `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` instead; see [CI/CD](4-ci-cd.md). To deploy on push from the Cloudflare dashboard, see [Cloudflare dashboard](4-ci-cd.md#cloudflare-dashboard).

## What it creates

`Cloudflare` from `spacefn/cloudflare`, in `infra/app.ts`, creates for each stage:

| From                          | Resource                                                                                     |
| ----------------------------- | -------------------------------------------------------------------------------------------- |
| each App                      | a Worker, with the client build as its assets                                                |
| `Database.make` with `d1`     | a D1 database, migrated when the Worker starts                                               |
| `Database.make` with `libsql` | nothing: it reads `DB_<NAME>_URL` and `DB_<NAME>_AUTH_TOKEN`                                 |
| `Queue.make`                  | a queue named `<stack>-<stage>-<name>`; the Worker consumes the queues of its entry's `jobs` |
| the entry's `schedule`        | a Cron Trigger on the Worker for each time, in UTC                                           |
| `app/durable-objects/`        | a Durable Object binding per class                                                           |
| `app/workflows/`              | a Workflow per class                                                                         |
| `Kv`, `Blob`                  | a KV namespace and an R2 bucket                                                              |
| `Bus`, `RateLimiter`          | the Durable Objects behind them                                                              |
| `Env.*` in `uses`             | vars, and Worker secrets for `Env.secret()`                                                  |

Queue names are unique per account, so they carry the Stack and the stage.

## Locally

`space dev` runs the same stack with `alchemy dev`: the Worker in workerd, with local D1, KV, R2, queues, Durable Objects and workflows. No account is needed, and the local state stays on your machine.

It serves on port 1337, or the next free one. `space dev --port 3000` serves on 3000, which must be free; in a Stack of several Apps, each takes the next port.

## Things to know

- **D1 has no transactions.** spacefn runs a migration, or other atomic work, as one batch.
- **KV is eventually consistent**, and keeps a value for at least 60 seconds; shorter TTLs are raised to 60.
- **State.** Alchemy keeps what each stage deployed in your Cloudflare account (`Cloudflare.state()`), so a deploy from CI and one from your machine see the same thing.
- **Bindings spacefn doesn't wrap** are read with `CloudflareEnv` from `spacefn/cloudflare/runtime`. The Platform doesn't add your own yet, such as a domain or Workers AI; set them in the Cloudflare dashboard for now.
