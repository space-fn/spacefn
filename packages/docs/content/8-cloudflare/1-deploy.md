---
icon: brand-cloudflare
---

# Deploy to Cloudflare

On Cloudflare, each App is a Worker: it serves the pages and routes, and runs its Jobs and its schedule. The client build is served as static assets in front of it.

Pick it in `infra/app.ts`:

```ts [infra/app.ts]
import { App } from "spacefn";
import { Cloudflare, Stack } from "spacefn/cloudflare";

import { Main } from "./db.ts";

export const Web = App.make("web", { uses: [Main] });

export default Stack.make("todo", { platform: Cloudflare, apps: [Web] });
```

Then deploy:

```bash
space deploy
```

The first deploy asks you to sign in to Cloudflare in the browser. In CI, set `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` instead; see [CI/CD](4-ci-cd.md). To deploy on push from the Cloudflare dashboard, see [Cloudflare dashboard](4-ci-cd.md#cloudflare-dashboard).

## What it creates

`Cloudflare` from `spacefn/cloudflare`, in `infra/app.ts`, creates for each stage:

| From                                  | Resource                                                                                     |
| ------------------------------------- | -------------------------------------------------------------------------------------------- |
| each App                              | a Worker, with the client build as its assets                                                |
| `Database.make` (D1, the default)     | a D1 database, migrated when the Worker starts                                               |
| `Database.make` with `durable-object` | nothing of its own: it lives in the Durable Object that opens it                             |
| `Database.make` with `libsql`         | nothing: it reads `DB_<NAME>_URL` and `DB_<NAME>_AUTH_TOKEN`                                 |
| `Database.make` with `postgres`       | a Hyperdrive connection to `DB_<NAME>_URL`, which pools the Worker's connections             |
| `Bucket.make`                         | an R2 bucket, bound only to the Apps that list it                                            |
| `Queue.make`                          | a queue named `<stack>-<stage>-<name>`; the Worker consumes the queues of its entry's `jobs` |
| each consumed queue                   | a `<name>-failed` queue, where Jobs go once they've used up their tries                      |
| the entry's `schedule`                | a Cron Trigger on the Worker for each time, in UTC                                           |
| `app/durable-objects/`                | a Durable Object binding per class                                                           |
| `app/workflows/`                      | a Workflow per class                                                                         |
| `Kv`                                  | a KV namespace for every App                                                                 |
| `Bucket` in `uses`                    | an R2 bucket each, so R2 must be on in your account                                          |
| `Bus`, `RateLimitStore`               | the Durable Objects behind them                                                              |
| `Env.*` in `uses`                     | vars, and Worker secrets for `Env.secret()`                                                  |

Queue names are unique per account, so they carry the Stack and the stage.

## Your domain

A Worker answers on its `workers.dev` address until you give it a hostname. `Cloudflare.make` sets it; the zone must already be in your Cloudflare account, and the DNS record and certificate are made for it.

```ts [infra/app.ts]
import { Cloudflare } from "spacefn/cloudflare";

export default Stack.make("todo", {
	platform: Cloudflare.make({ domain: "todos.example.com", workersDev: false }),
	apps: [Web],
});
```

| Option              | What it does                                                                                                    |
| ------------------- | --------------------------------------------------------------------------------------------------------------- |
| `domain`            | The hostname the Worker answers on. Left out, domains set in the dashboard are kept.                            |
| `workersDev`        | `false` turns off the `workers.dev` address and preview URLs. On by default.                                    |
| `compatibilityDate` | The Workers runtime's compatibility date. Pinned by spacefn, and raised with its releases.                      |
| `waf`               | Blocks bot probes on `domain` with a WAF rule. Off by default; see [Blocking bot probes](#blocking-bot-probes). |
| `memory`            | A Worker has `"128 MB"`, which can't be raised: more stops the deploy.                                          |

A hostname goes to one Worker. In a Stack of several Apps, give each its own with `App.make("web", { uses, platform: Cloudflare.make({ domain }) })`. `space dev` ignores `domain`, `workersDev` and `waf`.

## Blocking bot probes

Bots crawl every site for PHP files, WordPress logins and leaked secrets. `waf: true` blocks them with a WAF custom rule on the zone, before they reach the Worker:

```ts [infra/app.ts]
platform: Cloudflare.make({ domain: "todos.example.com", waf: true }),
```

It blocks these URIs, case-insensitive: `*.php*`, `*.env`, `*.aws*`, `/wp*`, `/vendor*`, `/function*`, `/.git*`, `/.svn*`, `/cgi-bin*`, `/phpmyadmin*`, `*/.config*`, `*/config.json`, `*/config.yml` and `*/config.yaml`. `/function*` also blocks an App's own `/functions` page: if you have one, set `probes: false` and list the rest in `paths`.

Give an object to add your own:

```ts [infra/app.ts]
waf: {
	paths: ["/admin*", "*.asp"], // more URI wildcards
	rules: ['ip.src.country eq "XX"'], // whole expressions in Cloudflare's Rules language
},
```

| Option   | What it does                                               |
| -------- | ---------------------------------------------------------- |
| `probes` | `false` leaves out the built-in list above. On by default. |
| `paths`  | More URI wildcards to block, such as `"/admin*"`.          |
| `rules`  | Rule expressions to block, each its own rule.              |

Every rule only matches requests to `domain` (`http.host eq "todos.example.com" and (...)`), so the zone's other hostnames are left alone.

Things to know:

- **It owns the zone's custom rules.** Cloudflare keeps one list of WAF custom rules per zone, and the deploy writes the whole list: rules added in the dashboard, or by another Stack, are replaced. Add yours in `paths` and `rules` instead. Destroying the Stack, or dropping `waf`, removes only the rules it made.
- **One WAF per zone.** `shop.example.com` and `admin.example.com` are one zone, `example.com`. In one Stack, a second App with `waf` on the same zone stops the deploy. Across Stacks nothing can check it, and each deploy would replace the other's rules, so turn it on in one of them.
- **A CI token** needs **Zone WAF Write** too; see [CI/CD](4-ci-cd.md#cloudflare-credentials).

## Locally

`space dev` runs the same stack with `alchemy dev`: the Worker in workerd, with local D1, KV, R2, queues, Durable Objects and workflows. No account is needed, and the local state stays on your machine.

It serves on port 5173, and Observe on 4318; each must be free. `space dev --port 3000` serves on 3000 instead; in a Stack of several Apps, each takes the next port, and Observe the one after them.

## Things to know

- **D1 has no transactions.** spacefn runs a migration, or other atomic work, as one batch.
- **KV is eventually consistent**, and keeps a value for at least 60 seconds; shorter TTLs are raised to 60.
- **State.** Alchemy keeps what each stage deployed in your Cloudflare account (`Cloudflare.state()`), so a deploy from CI and one from your machine see the same thing.
- **Bindings spacefn doesn't wrap** are read with `CloudflareEnv` from `spacefn/cloudflare/runtime`. The Platform doesn't add your own yet, such as Workers AI; set them in the Cloudflare dashboard for now.
- **Static files skip the Worker.** Cloudflare answers the client build and `app/public/` before your app runs, so middleware never sees those requests. The build writes a `_headers` file that gives them the same security headers as responses, and an `.assetsignore` that keeps every dotfile but `.well-known/` out of the upload (a `.env` in `app/public/`, Vite's manifest), as the Bun Platform refuses them. Put your own `_headers` or `.assetsignore` in `app/public/` to replace them.
