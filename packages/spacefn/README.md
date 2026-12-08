# spacefn

**Write the app. spacefn writes the wiring.**

The full-stack TypeScript framework on [Effect](https://effect.website). Put pages, routes, SQL and jobs in folders with fixed names, and get an app that's typed from the SQL to the browser, with auth, queues, mail and an observability dashboard built in. One command deploys it to **Cloudflare Workers**, or to your own server on **Bun** in Docker.

Start a new app with the scaffolder:

```sh
npm create spacefn@latest my-app
```

This one package has everything: the framework, both Platforms, the Vite plugin and the `space` CLI. An app's `infra/app.ts` is its Stack, which Alchemy deploys, so the app also installs `alchemy` and its Platform's provider: `@alchemy.run/cloudflare`, or `@alchemy.run/docker` on Bun. The providers are optional peers, so a Bun app never downloads workerd.

| Import                       | For                                                                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `spacefn`                    | App code: routes, pages, `html`, services, Jobs, Events, Mail, auth; `App`, `Env`, `Database`, `Queue`, `Schedule` |
| `spacefn/infra`              | `infra/app.ts`: `Stack`, `variables`                                                                               |
| `spacefn/cloudflare`         | The Cloudflare Platform, for `infra/app.ts`                                                                        |
| `spacefn/bun`                | The Bun Platform (Docker), for `infra/app.ts`                                                                      |
| `spacefn/testing`            | Tests: `testApp(App)` boots an App in memory, with a fresh database and Mail, Job and Event fakes                  |
| `spacefn/assets`             | `assets(...)`, the asset entries' tags; the Vite plugin provides it                                                |
| `spacefn/cloudflare/runtime` | Cloudflare bindings spacefn doesn't wrap, through `CloudflareEnv`                                                  |
| `spacefn/bun/runtime`        | The Bun server, and `libsqlDatabase` for local files                                                               |
| `spacefn/vite`               | The Vite plugin, in `configs/vite.ts`: `space()`                                                                   |
| `spacefn/platform`           | The Platform's services, in `app/entry.ts`; the Vite plugin provides it                                            |
| `spacefn/internal/*`         | Generated code, the CLI and the editor extension; not a public API                                                 |

Read the [docs](https://github.com/space-fn/spacefn/blob/main/packages/docs/content/index.md).

## License

Apache-2.0
