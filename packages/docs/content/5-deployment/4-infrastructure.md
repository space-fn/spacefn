---
icon: building-factory-2
---

# Infrastructure

`infra/app.ts` says what a deploy creates. You list your Apps, what each uses and the Platform; spacefn works out the cloud resources from that, so you never write a Worker, a queue or a bucket by hand.

Its default export, `Stack.make(...)`, is an [Alchemy](https://alchemy.run) stack. `space deploy` generates `.space/`, builds first on AWS, then runs `alchemy deploy infra/app.ts`. The file stays in your app on purpose: when you need a resource spacefn doesn't make, you can see where it goes.

```ts [infra/app.ts]
import { App } from "spacefn";
import { Cloudflare } from "spacefn/cloudflare";
import { Stack } from "spacefn/infra";

import { Main } from "./db.ts";
import { AppUrl, ResendKey } from "./env.ts";

export const Web = App.make("web", { uses: [Main, AppUrl, ResendKey] });

export default Stack.make("todo", { platform: Cloudflare, apps: [Web] });
```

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

## Raw Alchemy resources

When spacefn has no Resource for what you need, make the Alchemy resource yourself and hand it to an App with `bind`. Each key is the binding's name, in capitals:

```ts [infra/app.ts]
import * as CF from "@alchemy.run/cloudflare";

export const Web = App.make("web", {
	uses: [Main],
	bind: { AUDIT: CF.KV.Namespace("AUDIT") },
});
```

On Cloudflare each becomes a binding of the Worker, read in Cloudflare-only code with `const { AUDIT } = yield* CloudflareEnv`. A name spacefn's own bindings use, such as `KV`, stops the deploy.

AWS and Node have no bindings: each value must be a string, which the App gets as an env variable. Bind what the App needs of the resource, such as its URL:

```ts [infra/app.ts]
bind: { AUDIT_QUEUE_URL: Effect.map(AWS.SQS.Queue("AUDIT"), (queue) => queue.queueUrl) },
```

On AWS the Function gets no permissions for a bound resource: grant them in the stack yourself. A resource bound to several Apps is made once.

## Variables

Each App gets only the variables it lists in `uses`, read from `.env.<stage>` and the environment. Secrets become Worker secrets on Cloudflare. A variable an App needs (one with no default that isn't optional) must be set at deploy: `space deploy` fails before it changes anything and names the ones that are missing. libSQL databases add `DB_<NAME>_URL` and `DB_<NAME>_AUTH_TOKEN`, Postgres ones `DB_<NAME>_URL`, and every App gets `OTEL_EXPORTER_OTLP_ENDPOINT` and `_HEADERS`. An App that uses Observe gets `SPACE_OBSERVE_URL` and Observe's token. On Node, Observe gets a ClickHouse container on a network of its own, unless its `store` names a ClickHouse URL, which it then gets as a secret.

## Data

In the `prod` stage, what holds data is kept: `space destroy`, or taking a database, bucket or Kv out of `infra/`, leaves the D1 database, R2 bucket, KV namespace, DynamoDB table, S3 bucket, Neon project or Docker volume in the account, and the plan lists it as orphaned. Delete it by hand once you are sure. Other stages delete their data with the Stack. `retain` names the stages that keep theirs:

```ts [infra/app.ts]
export default Stack.make("todo", { platform: Node, apps: [Web], retain: ["prod", "staging"] });
```

`retain: []` deletes data with the Stack in every stage.

A Stack's resources are named after their App (`web-Worker`), so adding a second App to a Stack changes nothing of the first. A Stack of one App deployed by an older spacefn is renamed in place on its next deploy; the plan says `renamed from`. Do that deploy before adding a second App: upgrading and adding the App in one deploy replaces the first App's resources.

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

State holds every secret the Stack deployed, readable by whoever can read the store. Set `ALCHEMY_STATE_PASSPHRASE` (in `.env.<stage>`, or as a CI secret) and they are encrypted in it, with AES-256-GCM under a key made from the passphrase. Turn it on at any time: the next deploy encrypts what is there. From then on every deploy and destroy of that stage needs the same passphrase, and without it the secrets can't be read back, so keep it in a password manager. A deploy with a wrong or missing passphrase stops before it changes anything.
