# spacefn

**Write the app. spacefn writes the wiring.**

The full-stack TypeScript framework on [Effect](https://effect.website). Put pages, routes, SQL and jobs in folders with fixed names, and get an app that's typed from the SQL to the browser, with auth, queues, mail and an observability dashboard built in. It runs on **Bun** with Postgres and Redis, ready for Laravel Cloud or any host that runs a web process and a worker, or on **Cloudflare Workers** with `spacefn/cloudflare`.

Start a new app with the scaffolder:

```sh
bun create spacefn my-app
```

This one package has everything: the framework, both Platforms, the Vite plugin and the `space` CLI. A Bun app declares its Resources in `config/` and reads its settings from `.env`. A Cloudflare app's `infra/app.ts` is its Stack, which Alchemy deploys, so that app also installs `alchemy` and `@alchemy.run/cloudflare`; they are optional peers, so a Bun app never downloads workerd.

| Import                       | For                                                                                                         |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `spacefn`                    | App code: routes, pages, `html`, services, Jobs, Events, Mail, auth; `Env`, `Database`, `Queue`, `Schedule` |
| `spacefn/cloudflare`         | `infra/app.ts` of a Cloudflare app: `App`, `Stack`, the `Cloudflare` Platform                               |
| `spacefn/testing`            | Tests: `testApp(entry)` boots the app in memory, with a fresh database and Mail, Job and Event fakes        |
| `spacefn/assets`             | `assets(...)`, the asset entries' tags; the Vite plugin provides it                                         |
| `spacefn/cloudflare/runtime` | Cloudflare bindings spacefn doesn't wrap, through `CloudflareEnv`                                           |
| `spacefn/bun/runtime`        | The Bun server, worker and schedule, and `libsqlDatabase` for local files                                   |
| `spacefn/vite`               | The Vite plugin, in `configs/vite.ts`: `space()`                                                            |
| `spacefn/platform`           | The Platform's services, in `app/entry.ts`; the Vite plugin provides it                                     |
| `spacefn/internal/*`         | Generated code, the CLI and the editor extension; not a public API                                          |

Read the [docs](https://github.com/space-fn/spacefn/blob/main/packages/docs/content/index.md).

## License

Apache-2.0
