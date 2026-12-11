# spacefn

**Write the app. spacefn writes the wiring.**

The full-stack TypeScript framework on [Effect](https://effect.website). Put pages, routes, SQL and jobs in folders with fixed names, and get an app that's typed from the SQL to the browser, with auth, queues, mail and an observability dashboard built in. It runs on **Bun** with Postgres and Redis, ready for Laravel Cloud or any host that runs a web process and a worker, or on **Cloudflare Workers** with `spacefn/cloudflare`.

Start a new app with the scaffolder:

```sh
bun create spacefn my-app
```

This one package has everything: the framework, both Platforms, the Vite plugin and the `space` CLI. A Bun app declares its Resources in `config/` and reads its settings from `.env`. A Cloudflare app's `infra/app.ts` is its Stack, which Alchemy deploys, so that app also installs `alchemy` and `@alchemy.run/cloudflare`; they are optional peers, so a Bun app never downloads workerd.

Each import has one purpose, and no name is exported from two of them.

| Import                       | For                                                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `spacefn`                    | Server code: Endpoints, Models, Jobs, Events, Mail, auth, services; `Env`, `Database`, `Queue`                           |
| `spacefn/ui`                 | Contracts the browser and the server share: `Page`, `Query`, `Command`, `Form`, `Channel`, `Role`, `Paginated`, `Locale` |
| `spacefn/errors`             | The HTTP errors, such as `NotFound` and `Forbidden`, on both sides                                                       |
| `spacefn/html`               | HTML templates: `html`, `raw`, `once`, `escapeHtml`, `js`                                                                |
| `spacefn/datastar`           | Datastar Endpoints: `Datastar`                                                                                           |
| `spacefn/kit`                | The component Kit for Pages: `Ui`                                                                                        |
| `spacefn/kit/html`           | The Kit as `html` helpers, for Endpoints                                                                                 |
| `spacefn/kit/client`         | The Kit's browser script: `defineUi`, `showToast`                                                                        |
| `spacefn/kit.css`            | The Kit's stylesheet                                                                                                     |
| `spacefn/platform`           | The Platform's services, in `app/entry.ts`; the Vite plugin provides it                                                  |
| `spacefn/assets`             | `assets(...)`, the asset entries' tags; the Vite plugin provides it                                                      |
| `spacefn/testing`            | Tests: `testApp(entry)` boots the app in memory, with a fresh database and fakes                                         |
| `spacefn/libsql`             | A libSQL connection you open yourself, over HTTP                                                                         |
| `spacefn/postgres`           | A Postgres connection you open yourself                                                                                  |
| `spacefn/bun/runtime`        | Bun only: `libsqlDatabase` for local database files                                                                      |
| `spacefn/cloudflare`         | `infra/app.ts` of a Cloudflare app: `App`, `Stack`, the `Cloudflare` Platform                                            |
| `spacefn/cloudflare/runtime` | Cloudflare only: bindings spacefn doesn't wrap, through `CloudflareEnv`                                                  |
| `spacefn/observe`            | The Observe dashboard and its ClickHouse store                                                                           |
| `spacefn/vite`               | The Vite plugin, in `configs/vite.ts`: `space()`                                                                         |
| `spacefn/internal/*`         | Generated code, the CLI and the editor extension; not a public API                                                       |

Read the [docs](https://github.com/space-fn/spacefn/blob/main/packages/docs/content/index.md).

## License

Apache-2.0
