---
icon: brand-cloudflare
---

# Cloudflare

A spacefn app runs on Bun by default. It can run on Cloudflare Workers instead, with D1, KV, R2, Queues, Durable Objects and Workflows, deployed by `space deploy` through [Alchemy](https://alchemy.run). `bun create spacefn` asks which, and everything Cloudflare needs is in `spacefn/cloudflare`:

```ts [infra/app.ts]
import { App } from "spacefn";
import { Cloudflare, Stack } from "spacefn/cloudflare";

import { Main } from "./db.ts";

export const Web = App.make("web", { uses: [Main] });

export default Stack.make("todo", { platform: Cloudflare, apps: [Web] });
```

What changes from a Bun app:

- **`infra/` in place of `config/`.** The Resources are declared the same way, but each **App** lists the ones it `uses`, and the **Stack** in `infra/app.ts` names the Apps and the Platform. A project with `infra/app.ts` is a Cloudflare project.
- **`space deploy` in place of a host.** It creates the Workers, databases, queues and buckets, and `space destroy` deletes a stage.
- **Stages in place of environments.** `space deploy --stage staging` deploys a separate copy, reading its variables from `.env.staging` and the environment.
- **Several Apps** can share one Stack, such as a site and an admin, each a Worker of its own.

| Page                                    | What it covers                                               |
| --------------------------------------- | ------------------------------------------------------------ |
| [Deploy](1-deploy.md)                   | `space deploy`, what it creates, signing in                  |
| [infra/](2-infra.md)                    | The Resources, Apps and Stack                                |
| [Infrastructure](3-infrastructure.md)   | What each Resource becomes, and adding your own Alchemy ones |
| [CI/CD](4-ci-cd.md)                     | Deploying from GitHub, GitLab or the Cloudflare dashboard    |
| [Several Apps](5-apps.md)               | More than one App in a Stack                                 |
| [Durable Objects](6-durable-objects.md) | State and WebSockets per key                                 |
| [Workflows](7-workflows.md)             | Durable multi-step processes                                 |

## Stages

A stage is a separate copy of the app: its own Workers, databases, queues and state. `prod` is the default. Use one per environment (`staging`, `prod`) or per pull request (`pr-42`), and `space destroy` the ones you're done with.

```bash
space deploy                    # stage prod
space deploy --stage staging    # another copy, with its own resources
space destroy --stage staging   # delete that copy, its data included (prod keeps its data)
```

Each stage reads its variables from `.env.<stage>` and from the environment, never from `.env`. A deploy stops before it changes anything when a variable an App needs is set in neither, and names it. `space check --stage prod` checks that ahead of time. `space migrate`, `migrate:status`, `migrate:fresh` and `db:seed` take `--stage` too.

## Health

Cloudflare has no health checks of its own; point an uptime check at `/up?deep`. See [Health](../5-deployment/index.md#health).
