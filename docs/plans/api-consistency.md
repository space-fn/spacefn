# Plan: API consistency

## Context

An audit of spacefn's public API (2026-12-11) found the same concepts under different names, APIs that belong together, and DX rough edges. The user agreed to every fix below. This release is breaking, so there is no deprecation shim: old names are removed, and the CHANGELOG has a migration table.

Rules settled in the audit, which become ADRs in step 9:

- **Each import path has one purpose; no name is exported from two paths.** The root `spacefn` is not a superset of any subpath.
- **Env names are Laravel Cloud's.** For a non-PHP app, Cloud injects `DATABASE_URL`, `REDIS_URL`, `REDIS_PREFIX`, `AWS_BUCKET`, `AWS_ENDPOINT_URL`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_URL`. User-set keys use Laravel's names (`APP_KEY`, `MAIL_*`, `RESEND_KEY`). `SPACE_*` names are only for values the framework sets itself.
- ADR 0008 (names are declared once) applies to every new API.
- **Declaration forms:** `.make(name, options)` for declared values; `.Class<T>(name)(fields, options)` only where you get instances (Model, Job, Event, Mailable, Notification); `Env.string(...)` stays as typed readers.

**Docs duty for every step:** update everything the change touches: `packages/docs/content`, the examples, the `packages/create-spacefn` template, `GLOSSARY.md`, the READMEs and the JSDoc examples. A step isn't done while `grep` still finds an old name anywhere. Step 9 then reads the docs from end to end.

## Waves

### Wave 1

**1. Import paths (#11, #19)** · status: done (55afc5fb..f44f966f)

- **Area:** `packages/spacefn/src/{index,ui,datastar,assets,platform}.ts`, a new `src/errors.ts`, `package.json` exports, the vite plugin, codegen, and every import in `examples/`, `packages/docs`, `packages/create-spacefn` and the other packages.
- **The map:**
  - `spacefn`: server declarations, services, the entry.
  - `spacefn/ui`: the shared contracts: Page, Query, Command, Form, Channel, Paginated, Role, Locale, Translation.
  - `spacefn/errors` (new): the HTTP errors.
  - `spacefn/datastar`: html, raw, once, escapeHtml, js, Datastar. `redirect` lives in the root only.
  - `spacefn/kit`, `spacefn/kit/html`, `spacefn/kit/client` and `spacefn/kit.css`: renamed from `ui/kit`, `ui/html`, `ui/client` and `ui/kit.css`.
  - `spacefn/assets` only, with no re-export from vite.
  - `spacefn/platform` is the only `platform`.
  - `bun/runtime`, `cloudflare/runtime` and `observe/runtime` move to `spacefn/internal/...`.
  - `spacefn/cloudflare` stops exporting the WAF and settings internals.
  - `toast` gets one home.
- **Done when:**
  - A script finds no runtime name exported from two public paths.
  - `pnpm check` and `pnpm test` pass.
  - `grep` finds no old path in the docs or examples.

- **What changed from the map:** the html helpers got their own `spacefn/html`; `spacefn/bun/runtime` and `spacefn/cloudflare/runtime` stay public with the app-facing helpers only, the rest is `spacefn/internal/*`; the client `toast` is `showToast` (`toast` stays the Ui component); `spacefn/vite` exports only `space`; the infra entries moved to `src/infra/public/`. A route is a Page only when it imports `Page`, `effect/ui` or `spacefn/kit`, since `Locale` from `spacefn/ui` serves Endpoints too. `space upgrade:code` moves an app's imports to the new paths.
- **Left for step 5:** `Event` and `Notification` are in the root and in `spacefn/ui`.
- **Left for step 6:** `errorPage` is two things: the entry's handler (root) and a kit component (`spacefn/kit/html`); rename one. `spacefn/cloudflare` exports `App` (the Stack App) and step 6 adds an `App` to the root: pick distinct names. `test/exports.test.ts` allows these three overlaps until then: remove them from `KNOWN_OVERLAPS`.

### Wave 2 (parallel)

**2. Storage (#2, part of #7)** · status: done (b59133ea..bf76ac0d)

- **Area:** `services/blob.ts`, `services/bucket.ts`, `bun/blob.ts`, `cloudflare/storage.ts`, and their users.
- **Change:**
  - Merge Blob into Bucket. The default store is a declared `Bucket.make(...)`, and `Blob` is only the stored-object type (was `BlobObject`).
  - Add `Bucket.url(key)` from `AWS_URL` for public files.
- **Done when:** no `Blob` service remains, and the tests cover `url`.

**3. Mail (#9, part of #7, part of #21)** · status: done (7e51f9fa)

- **Area:** `services/mail/**`, and the users of `MailDriver`, `MailOutbox` and `Mailer`.
- **Change:**
  - `Mail.log`, `Mail.memory`, `Mail.smtp()`, `Mail.resend()` and `Mail.ses()` replace `MailDriver`.
  - With no options, they read `MAIL_HOST`, `MAIL_PORT`, `MAIL_USERNAME`, `MAIL_PASSWORD`, `MAIL_FROM_ADDRESS`, `MAIL_FROM_NAME` and `RESEND_KEY`.
  - `MailOutbox` goes internal; tests use `app.mail.sent`.
  - `Mailer.make` moves to `spacefn/cloudflare`.
  - Fix the stale Alchemy comment.
- **Done when:** the app-facing mail exports are only `Mail`, `Mailable`, `MailError`, `Inbox` and `InboxError`.

**4. Keyed declarations (#4, #5 for Cache and Feature, #10, #14, part of #21)** · status: done (734c6cee)

- **Area:** `services/{rate-limiter,lock,cache,feature}.ts`, `cloudflare/rate-limiter.ts`, and their users.
- **Change:**
  - Use one root word for rate limits: `RateLimit`, `RateLimitExceeded`, `RateLimitStore` and `RateLimit.guard`.
  - `Cache` and `Feature` use `delete`, not `forget`.
  - `Lock.with(key, effect, options)`, uncurried.
  - `Feature.make` takes `const Name`.
  - Fix the Lock doc comment.
- **Done when:** no `RateLimiter`, `rateLimited` or `.forget(` remains in the public API, and `Feature.name` is a literal type.

**5. Realtime and typed Kv (#1, #13, #15, #5 for Bus, part of #17)** · status: done (64f00ea1)

- **Area:** `ui.ts` (Event and Notification topics only), `ui/define.ts` (refreshOn), `jobs/event.ts`, `notifications/`, `services/{kv,bus}.ts`, `realtime/`, and their users.
- **Change:**
  - Move the topic helpers to a browser-safe `Live` namespace in `spacefn/ui` (`Live.event(tag, key)`, `Live.notifications(user)`), and keep `Event` and `Notification` only in the root. Event classes import Models, so the browser can't import them.
  - `refreshOn` takes only the typed Event tags declared in `Register` (a literal union, as ADR 0008 allows), never a free-form string.
  - Add `Kv.make(name, { key, value })` and `Bus.make(name, { message })`; the raw string-keyed Kv and Bus go internal.
  - Rename presence `add`/`remove` to `join`/`leave`.
  - Change `Channel.presence(...)` to `Channel.make(path, { presence })`.
- **Done when:** no public API takes a free-form key or topic string.

### Wave 3 (parallel)

**6. The entry and declaration forms (#20, #3, part of #17, #18)** · status: done (563959be..51a252b6)

- **Area:** `app.ts`, `app-layer.ts`, `http/{cors,csrf,middleware,static,respond,access}.ts`, `auth/oauth*`, `console.ts`, `ui/form*`, `auth/role.ts`, `jobs/schedule.ts`, `testing/`, and every `app/entry.ts`.
- **Change:**
  - `App.entry(manifest, …)` adds `platform`, `resources` and `telemetry` itself.
  - A `Middleware` namespace holds cors, csrf, make (was `middleware`), staticFiles, errorPage, authenticated and oauthProvider.
  - `Console.make`, `Form.make` and `Role.make`.
  - A Job with no fields takes an optional payload.
  - Remove the `memoryPlatform` alias.
- **Done when:** the root has no lowercase helpers except where step 1 put them.
- **As built:**
  - The Platform reaches `App.entry` as the generated manifest's `capabilities` (imported from `spacefn/platform`), so spacefn never imports its own `spacefn/platform`.
  - `oauthProvider` became `OAuth.provider`, next to the rest of OAuth, not a `Middleware` member.
  - `Role.of` keeps its name: it reads a Role, it doesn't declare one.
  - `Input.clientAddress`, `Input.clientNetwork` and `Totp.base32Encode`/`Totp.base32Decode` left the root too.
  - `space upgrade:code` rewrites `Console.command` and `Form.of`. The other changes are in the CHANGELOG.

**7. One handle per database (#12)** · status: done (2699c3f3..984c2741)

- **Area:** `db/`, codegen for `#space/db/*`, the models in the examples and docs.
- **Change:** models take `db: Main`, the `Database.make` value. Whatever the generated module adds moves onto that value.
- **Done when:** no `#space/db/` import remains in app code.

**8. Page options (#16)** · status: dropped (one object types every argument, but keeping the page's exact type needs effect/ui types it does not export; the user chose to keep the builder)

- **Area:** `ui/page.ts`, the routes in the examples and docs.
- **Change:** `Page.make({ access, params, search, init, update, view })`.
- **Stop and ask** if one object literal infers worse than the builder does.

### Wave 4

**9. Env, full docs pass, ADRs and changelog (part of #7, #6, #21)** · status: done (81c7fd77)

- Bun reads `REDIS_PREFIX`, defaulting to `space:`.
- Correct the docs that say `DB_*_URL`.
- Add ADRs for the import-path rule and the env-name rule.
- Read every page of `packages/docs/content`, the READMEs, the template and `GLOSSARY.md` end to end, so they match the new API.
- Add a CHANGELOG 0.22.0 entry with a before/after migration table. Replace the draft 0.22 entry, which still says `MailDriver.*` and Mail aliases. Cover, from Wave 2:
  - Storage: the Blob service is gone; declare a bucket with `Bucket.make`; `Bucket.download`, `Bucket.url` (`AWS_URL`); `BlobObject` is `Blob`.
  - Mail: `Mail.log`, `Mail.memory`, `Mail.smtp()`, `Mail.resend()`, `Mail.ses()` replace `MailDriver` and read `MAIL_*` and `RESEND_KEY` on send; `Mailer.mail` lives in `spacefn/cloudflare/runtime`; `Mail.ses` takes no Mailer.
  - Keyed declarations: `RateLimit.guard` (was `rateLimited`), `RateLimitStoreError` (was `RateLimiterError`; the store failed), `delete` on Cache and Feature, `Lock.with(key, effect, options)`. No `RateLimitExceeded`: an exceeded limit stays `TooManyRequests` (429).
  - Realtime: `Kv.make` and `Bus.make`; raw `Kv`/`Bus` are internal; `Live.event` and `Live.notifications` in `spacefn/ui`; presence `join`/`leave`; `Channel.make(path, { presence })`.

**10. Final check and release** · status: done (53aaa2e4)

- `pnpm check`, `pnpm test`, and `pnpm install --frozen-lockfile` from a fresh clone.
- Build the docs site.
- Bump to 0.22.0, land on main and run the release workflow.

Landing: merge

Landed: merge 5b927870 on main, released as 0.22.0. Dropped: step 8 (#16, Page keeps its builder).
