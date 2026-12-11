<p align="center">
	<picture>
		<source media="(prefers-color-scheme: dark)" srcset="docs/brand/spacefn-mark.svg" />
		<img src="docs/brand/spacefn-mark-on-light.svg" alt="spacefn" width="112" />
	</picture>
</p>

# spacefn

**Write the app. spacefn writes the wiring.**

The full-stack TypeScript framework on [Effect](https://effect.website). Put pages, routes, SQL and jobs in folders with fixed names, and get an app that's typed from the SQL to the browser, with auth, queues, mail and an observability dashboard built in. It runs on **Bun** with Postgres and Redis, ready for Laravel Cloud or any host that runs a web process and a worker, or on **Cloudflare Workers** with `spacefn/cloudflare`.

```sh
bun create spacefn my-app
cd my-app && cp .env.example .env && bun install && bun run dev
```

```txt
my-app/
├── config/             env.ts, db.ts, queue.ts: the Resources, read from .env
├── app/
│   ├── entry.ts        the app's services, queue and cron handlers, middleware and error handling
│   └── routes/         pages and HTTP endpoints, and _middleware.ts around them
├── database/<name>/    migrations/ and queries/ in SQL, typed for you
├── console/            scripts, run with bun space <name>
├── modules/<feature>/  a feature's logic, views, client code and tests
├── lib/                code features share: UI kit, design tokens, helpers
└── configs/            vite.ts, vitest.ts, tsconfig.json
```

Read the [docs](packages/docs/content/index.md), starting with [Getting started](packages/docs/content/1-getting-started.md).

## Packages

| Package          | What it is                                                                                |
| ---------------- | ----------------------------------------------------------------------------------------- |
| `spacefn`        | Everything an app installs: the framework, both Platforms, the Vite plugin, the CLI       |
| `spacefn-docs`   | spacefn's docs and the reader `space docs` shows them with, a dev dependency of every app |
| `create-spacefn` | `bun create spacefn`                                                                      |
| `vscode-spacefn` | VS Code: SQL checked against migrations, Datastar and CSS in templates                    |

Inside `packages/spacefn/src/`, each area is a folder, and `test/boundaries.test.ts` keeps them apart:

| Folder        | Import                                                      | What it is                                                        |
| ------------- | ----------------------------------------------------------- | ----------------------------------------------------------------- |
| (the rest)    | `spacefn`, …                                                | The core: routes, pages, Resources, services, jobs, auth, codegen |
| `sql/`        | `spacefn/internal/sql`                                      | Parses and checks migrations and queries, with no dependencies    |
| `bun/`        | `spacefn/bun/runtime`, `spacefn/internal/bun`               | Runs the app on Bun: the web server, the worker and the schedule  |
| `cloudflare/` | `spacefn/cloudflare/runtime`, `spacefn/internal/cloudflare` | Runs an App as a Worker                                           |
| `infra/`      | `spacefn/vite`, `spacefn/cloudflare`, `space`               | The CLI, the Vite plugin, and `App` and `Stack` for Cloudflare    |

The core never imports a Platform or the infra. The Platforms and the infra import the core by its package name (`spacefn/internal/runtime`), not by relative path, so a build shares one copy of it.

## Working on spacefn

```sh
pnpm install
pnpm check        # format, lint, typecheck
pnpm test
```

`examples/` holds apps on the workspace packages. `examples/starter` and `examples/starter-cloudflare` are copies of the `create-spacefn` template: `cd examples/starter && pnpm dev`. After changing the template, make the same change in them (a test fails until you do). Set `SPACE_TEST_DOCKER=1` to include the test that deploys to local Docker.

Config for the repo's tools lives in `configs/`. Commits follow conventional commits.

The docs are in `packages/docs/content/`. `cd examples/starter && pnpm docs` shows them as you write them, and their edit links open the files in your editor.

`pnpm run publish` lints and tests `spacefn`, `spacefn-docs` and `create-spacefn`, logs in to npm and publishes them. GitHub Actions publishes `vscode-spacefn` when a pull request into `release` is merged.

## License

Apache-2.0
