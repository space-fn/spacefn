# Changelog

## 0.12.0

spacefn 0.12 rebuilds the framework around Apps, Resources and Platforms (see `docs/v0.12/spec.md`). It is still 0.x: breaking changes may land before v1, without compatibility shims. `space upgrade` runs `space upgrade:code` to rewrite moved imports.

### Breaking

- **Datastar:** pages, actions, `Datastar` and `js` move from `spacefn` to `spacefn/datastar`; `page` and `action` are replaced by Pages and Endpoints.
- **Islands removed:** the React, Solid, Vue and Svelte islands and their codegen are gone. Use Effect UI Pages or Datastar.
- **http:** `route` is replaced by `Endpoint` with its access. Every App now refuses cross-site posts by default (a session-cookie post without browser signals is refused), and `redirect()` only goes to a path of the App unless given `external: true`.
- **Auth:** `sessionAuth` is replaced by the `Auth` Capability (`Auth.session`, `Auth.token`, `Auth.can`).
- **Jobs:** the `queue` and `cron` helpers are removed; the entry's `jobs`, `schedule` and `listen` run them. `App.make` no longer takes `consumes`; it checks the queues Jobs use.
- **db:** databases live in `database/` with forward-only TypeScript migrations.
- **CLI:** `space db` is replaced by `space migrate`, `migrate:fresh` and `db:seed`; `space doctor` is renamed `space check`; the import codemod is `space upgrade:code`; `space new` takes `--platform` instead of `--target`.
- **Platforms:** the Bun runtime is renamed `spacefn/node/runtime`.
- **Static files:** each App serves its own `app/public/` (`app/<name>/public/`); a root `public/` is an error.
- **Testing:** `testApp` boots an App in memory with fakes, replacing the previous `spacefn/testing` helpers.

### Added

- **Apps and infra:** `infra/app.ts` with `App.make` and `Stack.make`; the `Env`, `Database`, `Queue`, `Cron` and `Bucket` Resources, each App given only its own Resources at runtime; `space dev`, `build` and `deploy` run the Stack. `GET /up` and `GET /up?deep` health checks.
- **Platforms:** `spacefn/cloudflare`, `spacefn/node` and `spacefn/aws` behind one Platform interface. AWS Apps run on Lambda with SQS, EventBridge, DynamoDB and S3. Postgres through Neon (Hyperdrive or a URL). Cloudflare domains, `workers.dev` and compatibility date settings.
- **Effect UI:** `app/routes` files that import `effect/ui` become server-rendered, hydrated Pages; Queries and Commands over `effect/rpc` with access and errors, streaming Queries, `refreshOn` Events, command prechecks, `Form.of`, `refetchInterval` and typed search params. `app/head.ts` starts every Page's head.
- **http:** `Api.handle` serves Queries and Commands; `Http.client` with a breaker, retries and a 30-second timeout, `Http.fake` and `Http.real` for tests; `Upload.safeName`; `cors` middleware; security headers by default (nosniff, framing, Referrer-Policy, COOP, HSTS over https); client address behind trusted proxies; `Blob.download`.
- **Codegen:** typed tables for the Model drift check, `*.server.ts` pairing, Page search params, Lang keys, shared `#space/db/<name>.ts` across a Stack, and per-App module selection.
- **db:** a schema builder with dialect compilers and snapshots; `Migration.make` (with `transaction: false`); `Model.Class` with columns, conditions, relations, eager loading, factories, `Model.ref` and `Model.Translated`; transactions with after-commit effects; `contains`, `startsWith` and `endsWith` that escape wildcards; `spacefn/postgres` over sql-pg and pglite.
- **Auth:** `Auth.logoutAll`; API tokens with typed abilities, listing and revoking; TOTP recovery codes; key rotation for signed tokens; OWASP PBKDF2 counts off Workers; `/login?to=` redirects.
- **Jobs:** `Job.Class` with typed payloads, tries and backoff; `Event.Class` and `Listen.to`; `Schedule` with timezones converted to UTC; failed Jobs kept on the state database with `space jobs:failed` and `jobs:retry`.
- **Mail, cache, crypt, features:** the `Mail` Capability and `Mailable`; typed `Cache` keys on Kv and `Cache.persistence`; `Crypt.encrypted` Model fields bound to their column, with associated data and `sensitive`; `Feature.make` and `Feature.active` with `remember: false`.
- **Observe:** `spacefn/observe` receives OTLP JSON into ClickHouse (Node) or Basin (Cloudflare) and ships a dashboard (Overview, Requests, Exceptions, Queries, Jobs, Schedule, Logs, Metrics, Mail, trace waterfall) behind a token sign-in. Spans are named after Pages, Queries, Jobs and SQL; browser exceptions are forwarded.
- **i18n:** Lang files compiled to `.space/lang` with typed keys and an ICU subset; Locale chosen per request; `Lang.use`, `Lang.load`, `Lang.override` from Kv, `Lang.pick` and `Lang.remember`; `space lang:add` and `lang:set`; a dev `/__space/i18n` page for missing keys.
- **Kit:** a component Kit (`spacefn/ui/kit`, `ui/html`, `ui/client`, `kit.css`) with Effect and html renderers: forms and fields, overlays, navigation, tables, charts, pickers, sortable lists and kanban, chat parts, feedback and auth blocks, layout parts. `Ui.form`, `Ui.table`, `Ui.shell`, `Ui.qrCode` and `Ui.confirmDialog`. A `/__space/ui` showcase with a theme editor, and `make:theme` from tweakcn.
- **Testing:** the memory Platform with migrated in-memory databases; `testApp` with `rpc`, cookies, a fresh `APP_KEY` and the test's clock.
- **CLI:** `space new`, `space list`, `route:list`, `key:generate`, `feature:activate` and `feature:deactivate`, `migrate --pretend`; `make:module`, `model`, `migration`, `job`, `event`, `mail`, `page`, `auth` and `console`; app `console/` commands via `Console.command`; `space check --stage` and stage variables for console commands.
- **create-spacefn:** scaffolds `infra/`, the Kit, Observe and `--platform cloudflare|node`, typechecks with tsrs and tests its pinned versions.
- **Docs:** rendered as a website with clean URLs, served by spacefn on Cloudflare.

### Changed

- Password hashing, token signing, TOTP, base64url and schedule parsing use Effect's `Kdf`, `Mac` and `Cron`.
- Logs are one JSON line each outside `space dev`; generated code sorts the same under every locale.
- `space upgrade` moves everything spacefn needs in one install, or puts it back.

### Fixed

- **http:** many hardening fixes: body, form and RPC size limits, multipart caps, upload type checks, origin checks behind TLS proxies, percent-encoded redirects, exact-case routing, 405 and 400 answers, dotfiles and symlinks kept out of static serving, private caching by default.
- **db:** Postgres dollar-quoted bodies, params and `E''` strings in migrations; concurrent migrations; only changed fields written on update; TLS and statement timeouts on Postgres; D1 bytes columns.
- **Auth:** OAuth state cookie hardening, rate limits on sign-up and sign-in, NFKC passwords, token expiry caps, `APP_URL` required for mail links.
- **Jobs and queues:** JSON bodies on every Platform, timeouts, failed queues deployed, weekly and timezone schedules, duplicate Cloudflare triggers, no v8 deserializer.
- **Observe:** token compared in constant time, signed and expiring dashboard cookie, rate-limited sign-in and browser reports, bounded queries and retention.
- **Platforms:** Node drains connections, runs scheduled tasks once, finishes Jobs on SIGTERM and runs its container read-only; AWS and Node serve files with ETag and Range; Cloudflare refuses deploys that shadow a binding or share a domain.
- **i18n and Kit:** Locale matching by subtags, Secure lang cookie, plural arguments; Kit labels, dates and arrow keys follow the Page's Locale and direction.

## 0.9.0 – 0.11.1

These versions were not recorded in this changelog.

## 0.8.0

### Added

- `space upgrade` pins the latest `workerd` version for the detected package manager.

## 0.7.2

### Fixed

- Generated bindings now type `send-email` bindings as `SendEmail`.

## 0.7.1

### Changed

- Removed the obsolete `registerPages` generated helper; `registerRoutes` mounts pages and routes together.

## 0.7.0

### Changed

- Routes and pages are generated together in path-specificity order in `.space/routes.ts`.

## 0.6.0

### Added

- `space upgrade` updates framework dependency ranges and refreshes `docs/spacefn/` from the latest scaffold template.

## 0.5.0

### Added

- `spacefn/http`: `readUploads` and `putUpload` for multipart uploads with size limits and magic-byte type detection.
- `spacefn/ws`: `acceptSocket`, `broadcast`, `readMessage`, `requireWebSocket` helpers built on the Durable Object hibernation API.
- `SpaceError` now carries an optional HTTP `status`; `onError` maps it to a response.
- Docs: worked examples for file upload, WebSocket chat and scheduled jobs.

### Changed

- `cloudflare.config.ts` uses native `cf/config` (`defineConfig`) directly; `defineSpace` removed.
- Removed the `src/index.ts` barrel; import from sub-packages.

### Fixed

- `defineHandler` now maps `SpaceError` to its HTTP status (was always 500).
- Upload body cap enforced on chunked requests.
- Upload type is verified from magic bytes, not the client's `Content-Type`.

## 0.2.2

### Added

- Published VS Code extension metadata with a square transparent marketplace icon and refreshed extension README for VS Code Marketplace.
