# Changelog

## 0.24.1

- On Cloudflare, a database imported from `infra/db.ts` has its `layer`, migrations and queries without the App loading first, as `config/db.ts` does since 0.23.1 (#41).

## 0.24.0

- **Breaking:** a `"websocket"` Channel's `open`, `receive` and `close` move from `Channel.make` in `api.ts` to `Api.handle` in the `api.server.ts` beside it, keyed by the Channel's path, so server code no longer ships to the browser (#42). See [With WebSockets](packages/docs/content/6-guides/15-realtime.md#with-websockets).
  - To migrate, take the three hooks out of `Channel.make` and give them as `Api.handle({ "pages/:id": { open, receive, close } })`. `state`, `frames`, `incoming` and `maxFrameBytes` stay in `api.ts`.
  - `Channel.make` throws when given one of the hooks, and the App fails at startup when a websocket Channel has no `receive` in an `api.server.ts`.

## 0.23.1

- A database imported from `config/db.ts` has its `layer`, migrations and queries without the App loading first, as in a unit test that opens a database itself (#41).

## 0.23.0

- WebSocket Channels can host rooms, such as Yjs co-editing, on Bun as on Cloudflare (#40). See [Rooms](packages/docs/content/6-guides/15-realtime.md#rooms).
  - `frames: "binary"` carries bytes both ways in binary frames.
  - `open` and `close` run as a client connects and leaves.
  - Each hook gets `socket`, the client's connection: `send` to it alone, `broadcast` to the others on any server, its own `state`, and `close`.

## 0.22.2

- `spacefn/cloudflare/runtime` exports `configProvider(env)` again, so a Durable Object's own runtime can read the Worker's vars, and `Env` Resources resolve in it. See [Durable Objects](packages/docs/content/8-cloudflare/6-durable-objects.md#reading-env-vars) (#38).
- `space upgrade:code` rewrites more of the 0.22 Migration table (#39):
  - `spacefn/infra` imports become `spacefn/cloudflare`, and `App` moves to `spacefn`;
  - the 0.21 entry becomes `App.entry`, without the services it adds itself;
  - `Middleware.*`, `OAuth.provider`, `Input.*` and `Totp.*` replace the bare functions;
  - `Event.topic` and `Notification.topic` become `Live.event` and `Live.notifications`;
  - the `"RateLimiterError"` tag becomes `"RateLimitStoreError"` where it is caught.
    It also lists each `Kv.get`, `Kv.set` and `Kv.delete` call left for a hand rewrite.

## 0.22.1

- Diagrams: edges no longer share one line. Edges fanning out of or merging into a box each get their own lane between the rows of boxes, and their labels move with them. This matters most for trees and ER diagrams.
- Diagrams: edges leave a box in the order they head, so they don't cross on the way out, and an edge runs straight when its ends can line up.

## 0.22.0

The API is made consistent: each import path has one purpose, every name or key is declared once, and every variable has Laravel Cloud's name. This release breaks code on purpose, with no aliases for the old names. `space upgrade:code` moves imports to their new paths and rewrites the renames it can (marked ✓ below). The table lists the rest. See ADRs [0010](docs/adr/0010-one-purpose-per-import-path.md) and [0011](docs/adr/0011-env-names-are-laravel-clouds.md).

### Migration

| Area           | Before (0.21)                                                                                    | After (0.22)                                                                                                                                                            |
| -------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Imports ✓      | HTTP errors from `spacefn` or `spacefn/ui`                                                       | `spacefn/errors`                                                                                                                                                        |
| Imports ✓      | `html`, `raw`, `once`, `escapeHtml`, `js`, `Html` from `spacefn` or `spacefn/datastar`           | `spacefn/html`                                                                                                                                                          |
| Imports ✓      | `Paginated`, `Channel`, `Role`, `Locale`, `Translation` from `spacefn`                           | `spacefn/ui`                                                                                                                                                            |
| Imports ✓      | `spacefn/ui/kit`, `spacefn/ui/html`, `spacefn/ui/client`, `spacefn/ui/kit.css`                   | `spacefn/kit`, `spacefn/kit/html`, `spacefn/kit/client`, `spacefn/kit.css`                                                                                              |
| Imports ✓      | `toast` from `spacefn/ui/client`                                                                 | `showToast` from `spacefn/kit/client`                                                                                                                                   |
| Imports ✓      | `App` from `spacefn/cloudflare`                                                                  | `App` from `spacefn` (`Cloudflare` and `Stack` stay in `spacefn/cloudflare`)                                                                                            |
| Entry ✓        | `app(manifest, { services: [platform(manifest), resources(manifest), telemetry(manifest), …] })` | `App.entry(manifest, { services: […] })`, which adds the Platform, the Resources and telemetry itself                                                                   |
| Entry ✓        | `cors`, `csrf`, `middleware`, `staticFiles`, `errorPage`, `authenticated`                        | `Middleware.cors`, `Middleware.csrf`, `Middleware.make`, `Middleware.staticFiles`, `Middleware.errorPage`, `Middleware.authenticated`                                   |
| Entry ✓        | `oauthProvider(…)`                                                                               | `OAuth.provider(…)`                                                                                                                                                     |
| Entry ✓        | `clientAddress`, `clientNetwork`                                                                 | `Input.clientAddress`, `Input.clientNetwork`                                                                                                                            |
| Auth ✓         | `base32Encode`, `base32Decode`                                                                   | `Totp.base32Encode`, `Totp.base32Decode`                                                                                                                                |
| Console ✓      | `Console.command(…)`                                                                             | `Console.make(…)`                                                                                                                                                       |
| Forms ✓        | `Form.of(…)`                                                                                     | `Form.make(…)`                                                                                                                                                          |
| Jobs           | `SendDigests.dispatch({})` for a Job with no fields                                              | `SendDigests.dispatch()`                                                                                                                                                |
| Database       | `import Db from "#space/db/main.ts"`, `db: Db`, `Effect<A, E, Db>`                               | `import { Main } from "#config/db.ts"`, `db: Main`, `Effect<A, E, typeof Main.Identifier>`                                                                              |
| Storage        | the `Blob` service (`Blob.put`, `Blob.get`, …)                                                   | a declared bucket: `const Uploads = Bucket.make("uploads")`, then `Uploads.put`, `Uploads.get`, `Uploads.url` (`AWS_URL`); `Bucket.download` serves a file              |
| Storage ✓      | `BlobObject`                                                                                     | `Blob`, the stored object's type                                                                                                                                        |
| Mail           | `MailDriver.memory`, `.smtp`, `.resend`, `.ses`, `.cloudflare`                                   | `Mail.memory`, `Mail.log`, `Mail.smtp()`, `Mail.resend()`, `Mail.ses()`; on Cloudflare `Mailer.mail(…)` from `spacefn/cloudflare/runtime`                               |
| Mail           | driver options in code                                                                           | read when sending from `MAIL_HOST`, `MAIL_PORT`, `MAIL_USERNAME`, `MAIL_PASSWORD`, `MAIL_FROM_ADDRESS`, `MAIL_FROM_NAME` and `RESEND_KEY`; `Mail.ses()` takes no Mailer |
| Mail           | `MailOutbox` in tests                                                                            | `app.mail.sent`                                                                                                                                                         |
| Rate limits    | `rateLimited(Api)`                                                                               | `RateLimit.guard(Api)`                                                                                                                                                  |
| Rate limits ✓  | `RateLimiterError`                                                                               | `RateLimitStoreError` (the store failed); an exceeded limit is still `TooManyRequests` (429)                                                                            |
| Cache, Feature | `.forget(key)`                                                                                   | `.delete(key)`                                                                                                                                                          |
| Lock           | `ShopSync.with(id, options)(effect)`                                                             | `ShopSync.with(id, effect, options)`                                                                                                                                    |
| Kv             | the raw `Kv` service, `Kv.get("key")`                                                            | `const LastOpened = Kv.make("workspaces:last", { key, value })`, then `LastOpened.get(id)`                                                                              |
| Bus            | the raw `Bus` service, `Bus.publish("topic", text)`                                              | `const TodosChanged = Bus.make("todos", { message })`, then `TodosChanged.publish(…)`                                                                                   |
| Realtime ✓     | `Event.topic(E, key)`, `Notification.topic(user)` in `refreshOn`                                 | `Live.event(E, key)`, `Live.notifications(user)` from `spacefn/ui`                                                                                                      |
| Realtime       | `Channel.presence(path, { member, … })`                                                          | `Channel.make(path, { presence: (user) => …, … })`                                                                                                                      |
| Realtime       | presence store `add`, `remove`                                                                   | `join`, `leave`                                                                                                                                                         |

### Added

- **`REDIS_PREFIX`:** every key spacefn writes to Redis starts with it, `space:` by default, so Apps can share one Valkey.
- **`Feature.name`** is the declared literal type.

### Changed

- **The root `spacefn` is the server API only.** It no longer re-exports `spacefn/ui`, `spacefn/html` or `spacefn/errors`, and no name is exported from two paths. `spacefn/vite` exports only `space`.
- **A route is a Page** only when it imports `Page`, `effect/ui` or `spacefn/kit`.
- **D1 has no transactions:** write there with `atomic`, which runs as one batch.
- **The manifest imports the databases before the routes**, so a route may call a database's queries as it loads.

## 0.21.0

spacefn now runs on Bun and deploys to Laravel Cloud by default. Cloudflare stays, behind `spacefn/cloudflare`. See [Deployment](packages/docs/content/5-deployment/1-laravel-cloud.md) and [Cloudflare](packages/docs/content/8-cloudflare/index.md).

### Changed

- **Imports moved:** `App`, its `uses` and `Stack` come from `spacefn/cloudflare`, beside `Cloudflare`. `spacefn` keeps `Locale`, `Env`, `Database`, `Queue`, `Bucket` and `Schedule`. `alchemy` and `@alchemy.run/cloudflare` are optional peers that only a Cloudflare app installs.
- **A Bun app is one App:** its Resources are exported from `config/*.ts`, with no `infra/`, no `App.make` and no `uses`. Its name comes from `package.json`, and `.env.example` is written from what `config/` declares. A project with `infra/app.ts` is a Cloudflare app, as before.
- **Settings from `.env`:** a Bun app reads `.env` and Laravel Cloud's keys as they are: `APP_KEY`, `APP_URL`, `DATABASE_URL`, `DATABASE_URL_<NAME>`, `REDIS_URL`, `AWS_*`, `PORT`, `OTEL_*`. A missing required key fails at boot, with every missing key named at once.
- **Postgres by default:** a Bun database is Postgres at `DATABASE_URL`, and PGlite in `.space/` without it. libSQL stays, at `DB_<NAME>_URL`. `migrate:rollback` is gone: migrations go forward only.
- **Redis for the Capabilities:** Kv, Cache, Lock, RateLimiter, the Bus, Presence and the queues use Redis at `REDIS_URL`, and memory without it. The libSQL state database is gone.
- **The Worker:** `bun space work` runs the queues and the schedule; `bun space serve` runs the web server on `PORT`, on `::`. `SPACE_ROLE` takes `work`. Failed Jobs are kept in Postgres (`space_failed_jobs`).
- **Logs are JSON:** a deployed app writes one JSON line per log to stdout, with the trace ids and a failure's stack, as Laravel Cloud's Logs tab reads them. The "is listening" line is one of them, and `/up` is left out of the request log.
- **Bucket on S3:** a Bun Bucket is a folder of `AWS_BUCKET` through Bun's S3 client, and the local file system without it.
- **`ClickHouse.make` takes a required `url`**, an Env, since nothing provisions one.
- **The generators write `config/`** in a Bun app, and `make:auth` prints the `APP_KEY` line for `config/env.ts`.
- **`bun create spacefn`** asks Bun (Laravel Cloud, the default) or Cloudflare. The Bun starter has `config/`, `console/` and `.env.example`, and its README gives the Laravel Cloud settings.
- **The VS Code extension** starts in any folder with `configs/vite.ts`, so it finds Bun apps too.

### Added

- **Inbound mail on Bun:** `POST /_space/inbox`, signed the Standard Webhooks way with `INBOX_SECRET`.
- **Observe on Bun:** `Observe.make` in `config/` adds the dashboard as a second app, its store in Postgres at `DATABASE_URL_OBSERVE`.
- **Channels across servers:** Channels fan out through Redis, SSE by default and WebSocket opt-in, and a deploy's SIGTERM ends every stream so clients reconnect.
- **Native clients:** a database's `SqlClient` (`PgClient` on Postgres), `Redis` and a Bucket's `S3Client`, reached from their declarations.

### Removed

- `spacefn/bun` (the Docker Platform), `spacefn/infra` and the Docker deploy. `space deploy` and `space destroy` are for Cloudflare apps only.
- A Bun app can't set `locale` yet: its default Locale is `en`, picked from the `lang` cookie, then `Accept-Language`. On Cloudflare, `locale` on `App.make` still sets both.

## 0.20.2

### Fixed

- **The user shows twice with a rail account (#36):** with `accountAt: "rail"`, the sidebar no longer draws the user block in its footer, since the rail's account menu shows them.

## 0.20.1

### Added

- **A 503 for an outside service (#34):** `ServiceUnavailable` takes an optional `message`, so a handler can name what is down. `spacefn/ui` exports it, `PayloadTooLarge` and `UnsupportedMediaType`, so a Query or Command can declare them.

### Fixed

- **A bare `Ui.icon` is drawn 300px wide (#35):** an icon outside a Kit component is now `1em` square, the size of the text around it.

## 0.20.0

### Added

- **A rail section's own Pages (#31):** `ShellRailLink` takes `match`, more hrefs whose Pages are its own, and `current` to decide it outright. Only the section with the longest matching prefix is marked.
- **Top bar actions (#32):** `Ui.Shell.view` takes `actions`, drawn in the top bar before the theme toggle, such as `Ui.notifications`.
- **An account menu at the rail's foot (#33):** `accountAt: "rail"` draws the account menu as the user's avatar at the rail's foot, with their name and email at its top, and `railFooter` adds more there. `Ui.rail` takes a `footer`, and `Ui.menu` an avatar `trigger` and a `header`.

## 0.19.0

### Added

- **The Shell's rail:** `Ui.Shell.view` takes a `rail` of the App's sections, drawn before the sidebar; with `nav` the sidebar lists the current section's Pages, and without it the rail stands alone. On a phone, `Ui.rail` is a bar of tabs along the bottom.

## 0.18.0

### Added

- **A Durable Object's WebSocket, through an Endpoint:** `forward(response)` from `spacefn/cloudflare/runtime` answers a web `Response` as it is, so an Endpoint can check access and then hand the upgrade to a room's Durable Object, `webSocket` and all (#26).
- **The Shell's brand and header:** `Ui.Shell.view` takes a `logo`, shown beside the App's name, and a `header` under it, such as a `Ui.switcher` of workspaces (#27).
- **Items as links:** `Ui.item(h, { href })` draws the whole row as a link (#28).

### Fixed

- **The closed sidebar leaves the tab order on a phone:** its links are no longer focused off-screen before the page's content (#29).

## 0.17.0

### Added

- **Live Queries scoped to a record or tenant:** `Event.Class(tag)(fields, { topic: "workspace" })` also publishes each dispatch for its workspace, and `refreshOn: ({ payload }) => [Event.topic(IssuesChanged, payload.workspace)]` reruns a Query only for its own; a `Model.ref` field keys by the row's primary key (#25).

## 0.16.1

### Fixed

- **The rail holds the start edge:** `Ui.rail` always shows before a sidebar, at the left in left-to-right pages and the right in right-to-left ones, whatever order they are written in, and stays full height as the page scrolls.
- **The sidebar follows the page's direction:** on a phone it slides in from the right in a right-to-left page, not from the left.

## 0.16.0

### Added

- **Links by scheme in Markdown:** `Markdown.link("mention", { resolve, render })` claims the links of one scheme, such as `[@Ada](mention:mem_…)`, in trusted and untrusted Markdown, and `resolve` gets each target once, with its text (#19).
- **A render's own context:** a Markdown extension names the type of what it looks things up in, and `md.render(source, { context })` passes it to each `resolve` and fence `render`, so one renderer serves every tenant (#21).
- **Rendered HTML on a Page:** `Ui.prose(h, { html })` draws a `TrustedHtml` string, such as `md.render(...)`'s `html` sent by a Query, with its diagrams and math (#20).
- **Email-only sign-in:** `Ui.login` with `password: false` asks only for the email, `sent` shows that the link went out, and `sending` holds the button. On a Page, `value`, `onEmail` and `onSubmit` go through the Model (#18).
- **Search results in the Shell palette:** `results` lists what the App found for the palette's text, under the links, with `loading` while it looks (#17).
- **Nested Shell links:** a link's `children` nest under it in the sidebar, open around the current Page and toggled with a chevron, and `sidebar` adds anything under the links, such as a `Ui.tree` (#23).
- **Moving tree items:** `Ui.tree` with `onMove` lets an item be dragged, or moved with Space and the arrow keys, before, after or into another, and gets `{ id, parent, index }`. `TreeItem` takes an `id` (#22).

## 0.15.1

### Fixed

- **A Query that dies no longer blanks the Page:** when a Page's Query handler fails with an error its `errors` don't list, the browser gives that Query a failed `AsyncResult` and the rest of the Page keeps working, as the Pages guide says. Before, the Page rendered on the server and went blank after hydration. A broken connection is still a defect.

## 0.15.0

### Added

- **Markdown at runtime:** `spacefn-docs/markdown` renders Markdown on a request, in a Worker or on Bun, with the same renderer as Docs sites: `Markdown.make({ languages })` then `md.render(source)` gives `{ html, title, toc, diagrams }` for `prose`. It is untrusted by default: raw HTML shows as text but for a few safe tags, links go only to http(s), mailto or a path, outbound links get `rel="nofollow ugc noopener noreferrer"`, and ids start with `user-content-`. `Markdown.inline` adds syntax such as `@mentions`, looked up once per page, and `Markdown.fence` renders a code block of your own (ADR 0037).
- **Footnotes and math:** `[^note]` footnotes and `$…$` / `$$…$$` math, rendered as MathML, in Docs sites, `.md` imports and at runtime.

## 0.14.4

### Fixed

- **`space dev` ports on Cloudflare:** the App serves on `http://localhost:5173` and Observe on `http://localhost:4318`, as documented, instead of both trying 1337. `--port` moves the Apps, and Observe takes the port after them. `space dev` warns when `APP_URL` in `.env` points elsewhere.

## 0.14.3

### Fixed

- **Commands with optional fields:** a Command whose payload has a `Schema.optional` field given as `undefined` no longer fails in the browser with "Expected JSON value". The field is left out of the request, and `testApp(...).rpc(...)` sends it the same way.

## 0.14.2

### Fixed

- **`space dev` Kit pages:** in an app that installs spacefn from npm, the Kit showcase and `/__space` pages no longer fail with "Package subpath './ui/client' is not defined by \"exports\"".

## 0.14.1

### Fixed

- **`space dev` and `space deploy` with Observe:** in an app that installs spacefn from npm, reading Observe's entry no longer fails with "spacefn/platform is provided by the spacefn Vite plugin". `space console` and `space repl` get their platform the same way.

## 0.14.0

Two Platforms remain: Cloudflare, the main one, and Bun, a server in Docker for self-hosting, down to a Raspberry Pi (ADR 0033).

### Breaking

- **AWS removed:** the AWS Lambda Platform (`spacefn/aws`), with its DynamoDB Kv, SQS Queue, SES receipt rules and Lambda build, is gone. The SES Mailer stays, on either Platform.
- **Node is Bun:** `spacefn/node` is `spacefn/bun` (and `spacefn/bun/runtime`), the `Node` Platform is `Bun`, the App option `node` is `bun`, and the platform name `"node"` is `"bun"`. The image runs on Bun only. `create-spacefn --platform node` still works as an alias for `bun`.
- **Postgres:** the `neon` driver is removed, and no Platform creates Neon projects. A `postgres` database takes its `DB_<NAME>_URL`; on Cloudflare it goes through a Hyperdrive connection made from that URL. Bind a Neon project as a raw Alchemy resource to keep one in the deploy.
- **Observe on Bun:** telemetry goes to Observe's own SQLite Database by default. ClickHouse is opt-in: `ClickHouse.make` with no URL runs a container, with a `url` it is your own server.
- **Observe token:** outside `space dev`, Observe fails at boot with `ENV_INVALID` unless `OBSERVE_TOKEN` is set.
- **Build output:** in a Stack of several Apps, `space build` and `vite build` write each Bun App to `dist/<app>/`; a Stack of one App still writes to `dist/`. A Dockerfile of your own copies `dist/${SPACE_APP}` into its runtime stage, as the generated ones now do.
- **Channel WebSockets:** a handshake from another site gets 403. A frame over 64 KiB closes the socket with 1009 (raise it per Channel with `maxFrameBytes`, up to 1 MiB), and a client that floods the queue is closed with 1008.
- **`db:seed --stage`:** it names the databases and asks first, like `migrate:fresh`; without a terminal, pass `--yes`.

### Added

- `Bun.make({ context, platform })`: deploy to another machine's Docker, such as `"ssh://pi@raspberrypi.local"`, and build the images for `"linux/arm64"` or `"linux/amd64"`.
- `Bun.make({ domains })`: HTTPS through a Caddy container, one domain per App in Stack order, with certificates from Let's Encrypt.
- CI builds a scaffolded Bun app's image for `linux/arm64`.

### Fixed

- `make:auth` sign-in redirects stay on the site: `//evil.test`, `/\evil.test` and paths with control characters go to `/`.
- Hashed Cloudflare assets under `/assets/*` get `Cache-Control: public, max-age=31536000, immutable`.
- Every generated Dockerfile declares the `SPACE_APP` build argument.
- A fresh Cloudflare app from `create-spacefn` installs under pnpm without stopping to ask about workerd's build script.
- Tests of an app inline spacefn, so they get the Vite plugin's entries.
- The `space` CLI runs in a Bun app: the Cloudflare failed-jobs backend, whose packages a Bun app doesn't install, loads only on Cloudflare.
- spacefn-docs finds its diagram assets before spacefn-diagram is built.
- The mini-saas example's `pnpm build` builds both its Apps.
- `renderMarkdown` says it is for Markdown you wrote: it keeps raw HTML and links as they are.

## 0.13.0

The API redesign: names are declared once, `send` is now and `queue` is later, durations are readable, and internals leave the public entry points (ADRs 0029 to 0032). `Mail.sender`, `Mail.inbox`, the `Mail.*` drivers and `make:mail` keep an alias for one minor version; every other rename breaks.

### Breaking

- **db:** `Model.Boolean` is `Model.Bool`; the root `Attachment` is `Model.Attachment`; `MailAttachment` leaves the root export. Model writes are statements that `yield*` runs and `db.atomic([...])` collects.
- **http:** an Endpoint's error statuses come from each error class's `httpApiStatus`; an undeclared failure is a 500.
- **Mail:** `Mail.sender` is `Mailer.make`, `Mail.inbox` is `Inbox.make`, the drivers are `MailDriver.*`, `Mail.job` is `Mail.queue`, and recipients go in the send options (`{ to, cc, bcc }`).
- **Notifications:** `Notify` is `Notification` (`send` and `queue`), `for` is `recipient`, `via` is `deliveries`; tests read `app.notifications.sent`, and `NotifyOutbox` and `Notify.memory` are gone.
- **Auth:** `Auth.token`, `tokens`, `revokeToken(s)` and `can` move to `ApiToken`; `Policy.for` is `Policy.make(Model, rules)`; `Role.has` is a Check; `SignedToken.make(purpose, { subject, ttl })` signs with `APP_KEY` and takes no secret.
- **Services:** `Cache.key` is `Cache.make(name, { key, value, ttl })` with its methods; `Feature.make` takes `per` (was `for`) and carries `active`, `activate`, `deactivate` and `forget`; `RateLimiter` is no longer public.
- **Platforms:** `Cloudflare.with` is `Cloudflare.make`; `memorySize` is `memory`, a Size such as `"512 MB"`, on every Platform.
- **Typed names:** `refreshOn` takes Event classes or tags from `Register["events"]`; `Page.search` takes a Schema record; `App.make({ modules })` checks `Register["modules"]`.
- **Events and Jobs:** `Listen.to(Event, ...)` is `Event.listen([...])`; `unique.for` is `unique.ttl`.
- **Channels and Observe:** `Channel.Here`, `Joining`, `Leaving` and `Reconnected`; `Observe.make(name, { access })` takes a Check.
- **Kit:** one export per block: `Table.view`/`Table.state`, `Shell.view`/`Shell.state`; the Kit's Command names are reserved.
- **i18n:** `Lang` is replaced by `Locale` and `Translation`; `space lang:add` and `lang:set` are `locale:add` and `locale:set`.
- **Durations:** every duration option takes `` `${number} ${Unit}` `` (`"30 seconds"`) or a `Duration`; bare numbers and `"Infinity"` are type errors. `staleTime` takes `"forever"`; CORS `maxAge` and Node's `idleTimeout` and `drainTimeout` take durations.
- **Internals:** `databases`, `mailerBinding`, `bucketBinding` and the password limits move to `spacefn/internal/runtime`; `pageView`, `apiClient`, `RPC_PATH` and `translationLayer` move to `spacefn/internal/ui`. Pass `{ iterations: 600_000 }` in place of `RECOMMENDED_ITERATIONS`.

### Added

- `Paginated.schema(Row)` for a Query's `success`; optional `success` and `errors` on Endpoints.
- `ApiToken` for issuing and checking API tokens with typed abilities; `Role.of` for Policy rules.
- A `bind` option that hands a raw Alchemy resource to an App.
- `make:mailable`, `make:query`, `make:command`, `make:endpoint` and `make:channel`.
- Codegen writes Event tags and modules into `.space/register.d.ts`.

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
