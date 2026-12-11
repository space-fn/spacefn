# create-spacefn

Creates a [spacefn](https://github.com/space-fn/spacefn) app.

```sh
bun create spacefn my-app
bun create spacefn my-app --platform cloudflare --lint
```

It asks whether the app runs on Bun (Laravel Cloud, the default) or Cloudflare Workers, unless `--platform cloudflare` or `--platform bun` says so (`node` is the old name for `bun`), and whether to add [oxlint](https://oxc.rs/docs/guide/usage/linter) and [oxfmt](https://oxc.rs/docs/guide/usage/formatter), unless `--lint` or `--no-lint` does. With them, the app gets their settings in `configs/` and `bun run check` (format, lint and types) and `bun run fmt`. The app is a small todo list: a page with form actions and a live list, a Postgres database with typed queries (PGlite locally; D1 on Cloudflare), CSRF protection, and a test.

```sh
cd my-app
cp .env.example .env
bun install
bun run dev
```

See the [docs](https://github.com/space-fn/spacefn/blob/main/packages/docs/content/1-getting-started.md).

## License

Apache-2.0
