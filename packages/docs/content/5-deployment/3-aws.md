---
icon: brand-aws
---

# AWS

Pick AWS when your company already runs there, or you want to pay per request. Each App is a Lambda Function behind a Function URL: it serves the pages, routes and client files, runs its Jobs from SQS and its schedule from EventBridge.

First add the Platform's packages as dev dependencies:

```bash
pnpm add -D @alchemy.run/aws @distilled.cloud/aws
```

Then pick `Aws` from `spacefn/aws` in `infra/app.ts`:

```ts [infra/app.ts]
import { App } from "spacefn";
import { Aws } from "spacefn/aws";
import { Stack } from "spacefn/infra";

import { Main } from "./db.ts";

export const Web = App.make("web", { uses: [Main] });

export default Stack.make("todo", { platform: Aws, apps: [Web] });
```

```bash
space deploy
```

`space deploy` builds each App first, then deploys. Alchemy reaches AWS with the usual credentials: `AWS_PROFILE`, or `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`, with `AWS_REGION`.

## Options

```ts [infra/app.ts]
export default Stack.make("todo", {
	platform: Aws.make({ memorySize: 2048, logRetention: "90 days" }),
	apps: [Web],
});
```

| Option         | Default     | What it does                                                                  |
| -------------- | ----------- | ----------------------------------------------------------------------------- |
| `memorySize`   | `1024`      | The Function's memory in MB; Lambda gives more CPU with more memory           |
| `logRetention` | `"30 days"` | How long CloudWatch keeps the Function's logs; `"forever"` never deletes them |

## What it creates

| From                     | Resource                                                                       |
| ------------------------ | ------------------------------------------------------------------------------ |
| each App                 | a Lambda Function with a Function URL, its client files inside it              |
| `Kv`, `RateLimiter`      | one DynamoDB table per Stack, with a TTL on each item's expiry                 |
| `Blob`                   | one S3 bucket per Stack                                                        |
| `Bucket.make`            | an S3 bucket                                                                   |
| `Queue.make`             | an SQS queue named `<stack>-<stage>-<name>`; the entry's `jobs` consume theirs |
| each `Queue.make`        | a `<name>-failed` queue, where Jobs go once they've used up their tries        |
| the entry's `schedule`   | an EventBridge rule for each time, in UTC                                      |
| `Database.make` postgres | nothing: it reads `DB_<NAME>_URL`                                              |
| `Database.make` neon     | a Neon project, its URL given to the Function                                  |
| `Env.*` in `uses`        | Function environment variables                                                 |

Each Function's role reaches only what its App lists in `uses`: its buckets and queues, and the Stack's table and Blob bucket. A Resource two Apps list is created once.

## The Function

`space build` bundles each App into `dist/lambda/<app>/`: one `index.js` with everything it imports, no `node_modules`, and the client build in `client/` beside it. The Function serves the App's `public/` and the client build itself; put CloudFront in front of it for a domain and caching.

A request, a batch of queued Jobs or a scheduled task may run for 30 seconds. A Job that fails is retried on its own, not with the rest of its batch.

## Databases

Lambda has no disk to keep, so a database is a server: `dialect: "postgres"` with `driver: "postgres"` (Supabase, RDS, any server at `DB_<NAME>_URL`) or `driver: "neon"`, or a remote libSQL database (Turso, `sqld`). `d1` and `durable-object` are Cloudflare's. Each Function instance keeps two connections at most, and Lambda starts an instance per request in flight (up to 1,000 an account by default), so a burst can ask for more than the server's `max_connections`. Use a pooler's URL, such as Supabase's or RDS Proxy, for anything with real traffic. See [Database](../6-guides/5-database.md#postgres).

## Locally

`space dev` runs an AWS App on Node, as the [Node Platform](2-node.md) does: Kv and the queues in the local state database, Blob and buckets in folders. Nothing reaches AWS.

## Things to know

- **Live Queries answer once.** A Function URL sends a response whole, when the handler returns, so a Query with `refreshOn` shows its first result and doesn't update. Use the Node or Cloudflare Platform for live pages.
- **Delays.** SQS holds a message for 15 minutes at most, so a longer `delay` is cut to 15 minutes.
- **Schedules.** EventBridge can't take a day of the month and a day of the week in one cron; such a cron stops the deploy.
- **State.** Alchemy keeps what each stage deployed in `.alchemy/`, on the machine that deployed. Pass `Stack.make` a shared `state` to deploy from CI; see [Infrastructure](4-infrastructure.md#state).
- **The `Bus`** has no one to reach: `Bus.publish` does nothing, and `Bus.watch` runs once.
