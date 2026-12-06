---
icon: brand-cloudflare
---

# Cloudflare

On Cloudflare, each App is a Worker: it serves the pages and routes, runs its Jobs and its schedule. The client build is served as static assets in front of it.

```sh
space deploy
```

The first deploy asks you to sign in to Cloudflare in the browser. In CI, set `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` instead; see [CI/CD](5-ci-cd.md). To deploy on push from the Cloudflare dashboard, see [Cloudflare dashboard](5-ci-cd.md#cloudflare-dashboard).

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

## Your domain

A Worker answers on its `workers.dev` address until you give it a hostname. `Cloudflare.with` sets it; the zone must already be in your Cloudflare account, and the DNS record and certificate are made for it.

```ts
import { Cloudflare } from "spacefn/cloudflare";

export default Stack.make("shop", {
	platform: Cloudflare.with({ domain: "shop.example.com", workersDev: false }),
	apps: [Web],
});
```

| Option              | What it does                                                                               |
| ------------------- | ------------------------------------------------------------------------------------------ |
| `domain`            | The hostname the Worker answers on. Left out, domains set in the dashboard are kept.       |
| `workersDev`        | `false` turns off the `workers.dev` address and preview URLs. On by default.               |
| `compatibilityDate` | The Workers runtime's compatibility date. Pinned by spacefn, and raised with its releases. |

A hostname goes to one Worker. In a Stack of several Apps, give each its own with `App.make("web", { uses, platform: Cloudflare.with({ domain }) })`. `space dev` ignores `domain` and `workersDev`.

## Locally

`space dev` runs the same stack with `alchemy dev`: the Worker in workerd, with local D1, KV, R2, queues, Durable Objects and workflows. No account is needed, and the local state stays on your machine.

It serves on port 1337, or the next free one. `space dev --port 3000` serves on 3000, which must be free; in a Stack of several Apps, each takes the next port.

## Things to know

- **D1 has no transactions.** spacefn runs a migration, or other atomic work, as one batch.
- **KV is eventually consistent**, and keeps a value for at least 60 seconds; shorter TTLs are raised to 60.
- **State.** Alchemy keeps what each stage deployed in your Cloudflare account (`Cloudflare.state()`), so a deploy from CI and one from your machine see the same thing.
- **Bindings spacefn doesn't wrap** are read with `CloudflareEnv` from `spacefn/cloudflare/runtime`. The Platform doesn't add your own yet, such as Workers AI; set them in the Cloudflare dashboard for now.
- **Static files skip the Worker.** Cloudflare answers the client build and `public/` before your app runs, so middleware never sees those requests. The build writes a `_headers` file that gives them the same security headers as responses, and an `.assetsignore` that keeps every dotfile but `.well-known/` out of the upload (a `.env` in `public/`, Vite's manifest), as the Node Platform and AWS refuse them. Put your own `_headers` or `.assetsignore` in `public/` to replace them.
