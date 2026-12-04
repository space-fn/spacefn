# spacefn

Full-stack TypeScript apps from folders of convention files, on [Effect](https://effect.website). Write pages, routes, SQL and jobs in `app/`; spacefn generates the wiring, and the `space` CLI runs, builds and deploys it, to **Cloudflare Workers** or to **Node** in Docker.

Start a new app with the scaffolder:

```sh
npm create spacefn@latest my-app
```

This one package has everything: the framework, both Platforms, the Vite plugin and the `space` CLI. An app's `infra/app.ts` is its Stack, which Alchemy deploys, so the app also installs `alchemy` and its Platform's provider: `@alchemy.run/cloudflare`, or `@alchemy.run/docker` on Node. The providers are optional peers, so a Node app never downloads workerd.

| Import                       | For                                                                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `spacefn`                    | App code: routes, pages, `html`, services, Jobs, Events, Mail, auth; `App`, `Env`, `Database`, `Queue`, `Schedule` |
| `spacefn/infra`              | `infra/app.ts`: `Stack`, `variables`                                                                               |
| `spacefn/cloudflare`         | The Cloudflare Platform, for `infra/app.ts`                                                                        |
| `spacefn/node`               | The Node Platform (Docker), for `infra/app.ts`                                                                     |
| `spacefn/testing`            | Tests: in-memory services, a test database and `testApp`                                                           |
| `spacefn/assets`             | `assets(...)`, the asset entries' tags; the Vite plugin provides it                                                |
| `spacefn/cloudflare/runtime` | Cloudflare bindings spacefn doesn't wrap, through `CloudflareEnv`                                                  |
| `spacefn/node/runtime`       | The Node server, and `libsqlDatabase` for local files                                                              |
| `spacefn/vite`               | The Vite plugin, in `configs/vite.ts`: `space()`                                                                   |
| `spacefn/platform`           | The Platform's services, in `app/entry.ts`; the Vite plugin provides it                                            |
| `spacefn/internal/*`         | Generated code, the CLI and the editor extension; not a public API                                                 |

Read the [docs](https://github.com/space-fn/spacefn/blob/main/packages/docs/content/index.md).

## License

Apache-2.0
