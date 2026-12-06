---
icon: building-factory-2
---

# Infrastructure

`infra/app.ts` is what a deploy creates. Its default export, `Stack.make(...)`, is an [Alchemy](https://alchemy.run) stack, so `space deploy` runs exactly `alchemy deploy infra/app.ts`. The file is yours: it lists the Apps, what each uses, and the Platform.

## From Resources to resources

The Platform turns each App's `uses` into Alchemy resources:

| Resource        | Cloudflare                                            | Node                                                   | AWS                                    |
| --------------- | ----------------------------------------------------- | ------------------------------------------------------ | -------------------------------------- |
| the App         | a Worker, with the client build as assets             | a Docker image and a container                         | a Lambda Function with a Function URL  |
| `Database.make` | a D1 database (`d1`); nothing for `libsql`            | a file in the data volume, or `DB_<NAME>_URL`          | `DB_<NAME>_URL`                        |
| `neon` driver   | a Neon project behind Hyperdrive                      | a Neon project                                         | a Neon project                         |
| `Bucket.make`   | an R2 bucket                                          | a folder in the data volume                            | an S3 bucket                           |
| `Queue.make`    | a Cloudflare Queue; a consumer for the entry's `jobs` | a table in the state database, run by the jobs process | an SQS queue, consumed by the Function |
| `schedule`      | a Cron Trigger on the Worker                          | the schedule process                                   | an EventBridge rule                    |
| `Env.*`         | a var, or a Worker secret for `Env.secret`            | a container variable                                   | a Function variable                    |

`Kv`, `Blob`, `Bus` and `RateLimiter` are Capabilities every App has: on Cloudflare a KV namespace, an R2 bucket and Durable Objects; on Node the state database and a local folder; on AWS a DynamoDB table and an S3 bucket. `app/durable-objects/` and `app/workflows/` are bound to the Worker on Cloudflare.

A Lambda Function answers in one piece, so AWS has no live updates: the `Bus` delivers nothing to subscribers there, and `Datastar.watch` does not update after its first draw. An event stream that ends is sent whole. One that doesn't end is ended 2 seconds before the Function's time runs out, with what it had sent, and a warning in the log. Let the page ask again on a timer there.

A Resource two Apps list, such as one database, is created once and shared.

## Variables

Each App gets only the variables it lists in `uses`, read from `.env.<stage>` and the environment. Secrets become Worker secrets on Cloudflare. A variable that isn't set is left out, so the App's own check names it when it starts. libSQL databases add `DB_<NAME>_URL` and `DB_<NAME>_AUTH_TOKEN`, Postgres ones `DB_<NAME>_URL`, and every App gets `OTEL_EXPORTER_OTLP_ENDPOINT` and `_HEADERS`. An App that uses Observe gets `SPACE_OBSERVE_URL` and Observe's token. On Node, Observe gets a ClickHouse container on a network of its own, unless its `store` names a ClickHouse URL, which it then gets as a secret.

## State

Alchemy records what each stage deployed, so the next deploy changes only what changed.

| Platform   | Where the state is                                                                  |
| ---------- | ----------------------------------------------------------------------------------- |
| Cloudflare | in your account, with `Cloudflare.state()`; `space dev` uses `Alchemy.localState()` |
| Node, AWS  | `Alchemy.localState()`, in `.alchemy/` at the app root                              |

`.alchemy/` is in `.gitignore`. Deploy a Node or AWS stage from one machine, or pass `Stack.make` a shared store as `state`:

```ts [infra/app.ts]
import * as CF from "@alchemy.run/cloudflare";

export default Stack.make("todo", { platform: Node, apps: [Web], state: CF.state() });
```
