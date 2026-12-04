---
icon: building-factory-2
---

# Infrastructure

`infra/app.ts` is what a deploy creates. Its default export, `Stack.make(...)`, is an [Alchemy](https://alchemy.run) stack, so `space deploy` runs exactly `alchemy deploy infra/app.ts`. The file is yours: it lists the Apps, what each uses, and the Platform.

## From Resources to resources

The Platform turns each App's `uses` into Alchemy resources:

| Resource        | Cloudflare                                            | Node                                                   |
| --------------- | ----------------------------------------------------- | ------------------------------------------------------ |
| the App         | a Worker, with the client build as assets             | a Docker image and a container                         |
| `Database.make` | a D1 database (`d1`); nothing for `libsql`            | a file in the data volume, or `DB_<NAME>_URL`          |
| `Queue.make`    | a Cloudflare Queue; a consumer for the entry's `jobs` | a table in the state database, run by the jobs process |
| `schedule`      | a Cron Trigger on the Worker                          | the schedule process                                   |
| `Env.*`         | a var, or a Worker secret for `Env.secret`            | a container variable                                   |

`Kv`, `Blob`, `Bus` and `RateLimiter` are Capabilities every App has: on Cloudflare a KV namespace, an R2 bucket and Durable Objects; on Node the state database and a local folder. `app/durable-objects/` and `app/workflows/` are bound to the Worker on Cloudflare.

A Resource two Apps list, such as one database, is created once and shared.

## Variables

Each App gets only the variables it lists in `uses`, read from `.env.<stage>` and the environment. Secrets become Worker secrets on Cloudflare. A variable that isn't set is left out, so the App's own check names it when it starts. libSQL databases add `DB_<NAME>_URL` and `DB_<NAME>_AUTH_TOKEN`, and every App gets `OTEL_EXPORTER_OTLP_ENDPOINT` and `_HEADERS`.

## State

Alchemy records what each stage deployed, so the next deploy changes only what changed.

| Platform   | Where the state is                                                                  |
| ---------- | ----------------------------------------------------------------------------------- |
| Cloudflare | in your account, with `Cloudflare.state()`; `space dev` uses `Alchemy.localState()` |
| Node       | `Alchemy.localState()`, in `.alchemy/` at the app root                              |

`.alchemy/` is in `.gitignore`. Deploy a Node stage from one machine, or pass `Stack.make` a shared store as `state`:

```ts [infra/app.ts]
import * as CF from "@alchemy.run/cloudflare";

export default Stack.make("todo", { platform: Node, apps: [Web], state: CF.state() });
```
