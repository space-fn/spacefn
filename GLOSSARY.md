# spacefn

The full-stack TypeScript framework on Effect: you write the app in folders of conventions and spacefn writes the wiring. By default it runs on Bun and deploys to Laravel Cloud; Cloudflare is opt-in through `spacefn/cloudflare`.

## Language

**Capability**:
Something the app uses without caring where it runs, such as Kv, Bucket, Queue, Database, Bus or Mail, each an Effect service.
_Avoid_: feature, driver, adapter

**Platform**:
Where the app runs and what provides every **Capability**: **Bun**, the default, or **Cloudflare**, opted into through `spacefn/cloudflare`.
_Avoid_: target, runtime, provider, deployment target

**Bun**:
The default **Platform**: a Bun server deployed to Laravel Cloud, whose **Capabilities** run on the managed services Laravel Cloud attaches and reads from `.env`.
_Avoid_: Node platform, self-hosted, Docker platform

**Cloudflare**:
The opt-in **Platform** under `spacefn/cloudflare`: Workers deployed by Alchemy from an `infra/` Stack, the only **Platform** with several **Apps**, Durable Objects and Workflows.
_Avoid_: Workers platform, edge

**Laravel Cloud**:
The host the **Bun** **Platform** targets: it builds the repo, runs `bun space` commands as web, worker and scheduled processes, and attaches Postgres, Valkey and object storage through env variables.
_Avoid_: Cloud, LC, the host

**Worker**:
The long-running `bun space work` process on **Bun** that runs the **Queue** consumers and the schedule, run by **Laravel Cloud** as a background process or worker cluster.
_Avoid_: queue worker, daemon, job runner

**Native client**:
The platform's own client behind a **Capability**, such as Effect's `Redis` service, Bun's `RedisClient`, a database's `PgClient` or a Bucket's `S3Client`, which an App reaches through the **Capability**'s declaration for what spacefn doesn't wrap, giving up portability.
_Avoid_: raw client, driver, underlying client, escape hatch

**App**:
One deployable unit of a project. On **Bun** a project is one implicit **App**; on **Cloudflare** a project can declare several with `App.make` in `infra/app.ts`, each with its routes, its entry and the **Resources** it may use.
_Avoid_: service, deployment

**Resource**:
A thing an **App** uses that exists outside its code, such as a database, queue, bucket or env variable, declared once as a typed value in `config/` and backed by whatever the **Platform** provides, on **Bun** from `.env`.
_Avoid_: binding, infrastructure item

**Database set**:
A **Cloudflare**-only **Resource** holding many SQLite databases that share one schema and its migrations, each opened by a typed key and created the first time it is opened.
_Avoid_: tenant database, namespace, shard, database pool

**Query**:
A named read a **Page** asks the server for, declared in a module's `api.ts` with its payload, result, `errors` and `access`.
_Avoid_: loader, fetch, endpoint

**Command**:
A named change a **Page** asks the server to make, declared like a **Query** and handled in the module's `api.server.ts`.
_Avoid_: action, mutation, endpoint

**Page**:
A route file under `app/routes/` (or `app/<app>/routes/`) that default-exports a `Page` builder: its params, **Queries**, model, messages and view, ending in an Effect UI component.
_Avoid_: view, screen, component

**Model**:
A Schema class for one table of one database, declared in its module, that reads and writes rows through a typed query builder.
_Avoid_: entity, record, repository

**Job**:
A Schema class for work done later on a **Queue** **Resource**, carrying its own handler, dispatched from server code and run by the **Worker** on **Bun**.
_Avoid_: task, message

**Event**:
A Schema class for something that happened, dispatched once and handled by every listener the **App**'s entry wires to it.
_Avoid_: signal, hook, notification

**Endpoint**:
A route file that default-exports a typed HTTP handler for callers other than **Pages**, such as webhooks or a public API, with the same params and required access as a **Command**.
_Avoid_: controller, API route, handler

**Observe**:
The built-in observability dashboard, added with `Observe.make()`, which receives the **App**'s traces, exceptions, logs and metrics over OTLP. On **Bun** it is opt-in and served by the **App** itself, since Laravel Cloud's Logs come first; on **Cloudflare** it is an **App** of its own in the Stack.
_Avoid_: telescope, monitor, APM

**Telemetry store**:
The **Capability** where **Observe** keeps traces, logs and metrics: Postgres on **Bun** (PGlite in `space dev`), Basin on **Cloudflare**.
_Avoid_: analytics database, warehouse, sink

**Exception group**:
All exceptions with the same fingerprint, kept in **Observe**'s own database with its counts, first and last seen, and status (open, resolved, ignored).
_Avoid_: issue, error, incident

**Feature**:
A named switch declared with `Feature.make`, resolved once per user (or the other Model its `per` option names) and stored, that server code checks before taking a new path.
_Avoid_: flag, toggle, experiment

**API token**:
A personal access token a user creates for callers that have no session, stored hashed, carrying typed abilities that an **Endpoint**'s `access` requires, issued and checked through `ApiToken`, not `Auth`.
_Avoid_: API key, bearer, PAT

**Kit**:
The styled UI pieces spacefn ships: one stylesheet and markup contract (`ui-<name>` classes, `data-variant`, CSS layers), drawn by Effect UI builders in **Pages** (`spacefn/kit`) and by `html` helpers in Datastar pages (`spacefn/kit/html`).
_Avoid_: design system, component library, widgets

**Theme**:
An **App**'s user-owned `theme.css` that holds only the **Kit**'s tokens, as `light-dark()` pairs with shadcn names, over the **Kit**'s shadcn neutral default, so each **App** changes its look without changing markup. Its **Docs sites** read the same tokens.
_Avoid_: skin, palette, design tokens file

**Prose**:
The **Kit**'s style for rendered Markdown (code blocks with titles, alerts, code groups, diagrams), shared by **Docs sites** and **Pages** that import `.md` files.
_Avoid_: typography, markdown styles, content styles

**Diagram**:
A `mermaid` code block in Markdown, written in the documented subset of Mermaid syntax and drawn as SVG by spacefn-diagram in the browser, coloured by **Prose** from the **Theme**.
_Avoid_: chart, Mermaid diagram, graph

**Shell**:
The **Kit**'s frame around signed-in **Pages**: sidebar, top bar, breadcrumbs, account menu, a ⌘K palette of the App's **Pages**, and toasts.
_Avoid_: layout, chrome, app frame

**Docs site**:
A folder of Markdown an **App** serves as a docs reader (sidebar, search, each page also as Markdown), declared with `Docs.make(name, { dir })` and rendered when building.
_Avoid_: content site, markdown site, blog

### Translation

**Locale**:
The language (and optional region) a request is served in, such as `en` or `fr-CA`, picked per request by the sources its route names, in order: a URL prefix, a query parameter, a header, a cookie or the App's own function.
_Avoid_: language, lang, culture

**Translation**:
The text one key (an id such as `cart.total`) has in one **Locale**, written in a subset of ICU MessageFormat; keys are typed from the default **Locale**'s **Lang file**.
_Avoid_: message, string, copy

**Lang file**:
An **App**'s JSON file that holds one **Namespace**'s **Translations** in one **Locale**, the source of truth that ships with the code.
_Avoid_: locale file, dictionary, resource bundle

**Namespace**:
A named group of **Translations**, such as `cart` or `kit`, the unit a **Page** loads with `t.load`; the **Kit**'s own **Translations** are the `kit` **Namespace**.
_Avoid_: domain, bundle, section

**Override**:
A **Translation** changed at runtime, without a deploy, that takes the place of the **Lang file**'s value for the same key and **Locale**.
_Avoid_: custom translation, patch

**Translated column**:
A **Model** field declared with `Model.Translated`, stored as one JSON column that maps each **Locale** to its value, where the default **Locale**'s value is required.
_Avoid_: translatable attribute, i18n field

### Data

**Column ref**:
A **Model**'s typed handle on one of its columns, such as `Product.sku`, which conditions, orders, aggregates and upsert keys take instead of a column name as a string.
_Avoid_: column name, field string

**Drift**:
A mismatch between a **Model** and the schema its migrations leave, such as a missing table or column, which is a type error.
_Avoid_: schema mismatch

**Scope**:
A plain function from a **Model**'s query to a narrower one, kept as a static on the **Model** and applied with `.pipe(...)`.
_Avoid_: named scope, query macro

**Default scope**:
A filter every query of a **Model** gets without asking; the only one is the filter that hides **Trashed** rows, and Apps can't declare their own.
_Avoid_: global scope

**Pivot**:
The table that links two **Models** in a many-to-many relation, holding only the two keys; a link that carries data is a **Model** of its own.
_Avoid_: join table, through table

**Trashed**:
A row of a soft-deleting **Model** whose `deletedAt` is set, hidden from queries unless they ask with `.withTrashed()` or `.onlyTrashed()`.
_Avoid_: archived, deleted (for a row that still exists)

**Paginated result**:
One page of a query's rows plus the counts a pager needs: `{ rows, total, page, perPage, pages }`.
_Avoid_: page (a **Page** is a route)

**Atomic write**:
Statements given to a database's `atomic([...])` that all apply or none do, on every driver: one transaction on Postgres (PGlite too) and libSQL, one batch on D1, where no transaction exists.
_Avoid_: batch (a Job batch is something else), bulk write, transaction (on D1)

### Mail

**Mailable**:
A Schema class for one kind of email, carrying its fields, subject, view and attachments but not its recipients, which each send names; rendered when it is sent: now with `Mail.send`, or later with `Mail.queue` on the queue its class names.
_Avoid_: email template, message

**Mailer**:
The **Resource** a **Cloudflare** **App** sends mail through from its own domain: a sending subdomain and its `send_email` binding, which `Mailer.mail` sends through. Resend, SES and SMTP need none.
_Avoid_: sender, mail domain, transport

**Inbox**:
The **Resource** that receives mail sent to some addresses on the **App**'s domain and hands each message to the handler the entry lists: from the mail provider's signed inbound webhook on **Bun**, from email routing on **Cloudflare**.
_Avoid_: mailbox, email route, inbound address

**Received mail**:
One message an **Inbox**'s handler gets, parsed into its sender, recipients, subject, bodies and attachments, with the original bytes beside them, which the handler can reply to, forward or reject.
_Avoid_: inbound message, incoming email, email event

### Notifications

**Notification**:
A Schema class for something a **Recipient** is told, sent through one or more **Deliveries**, now with `send` or later with `queue`.
_Avoid_: alert, message, event (an **Event** is something that happened), Notify, Notifications (all its verbs live on `Notification`)

**Delivery**:
One way a **Notification** reaches its **Recipient**: `mail`, `database` or `webhook`, each run and retried on its own.
_Avoid_: channel (a realtime channel is something else), driver, via

**Recipient**:
The **Model** row a **Notification** is for, usually a user, typed by the **Notification**'s `recipient` option.
_Avoid_: notifiable, target, user (when it may be a team)

### Authorization

**Check**:
A function an `access` takes that decides from the user, the payload and the loaded params whether a request may go on; `false` is a 403.
_Avoid_: policy (a **Policy** is per **Model**), guard, gate

**Policy**:
The rules for one **Model**, declared with `Policy.make`, one per **Action**, plus an optional `before` that decides first for every **Action**.
_Avoid_: gate, permission set, check

**Action**:
One named thing a **Policy** decides, such as `view` or `update`, typed from the **Policy**'s keys.
_Avoid_: ability (an **API token**'s word), permission, verb

**Role**:
A name such as `admin` kept in a user's `roles` column, typed through `Register`, that `access` asks for with `Role.has` and **Policy** rules read with `Role.of`; it grants nothing by itself.
_Avoid_: group, permission, team role (a team member's role lives on the App's own membership **Model**)

### Storage

**Attachment**:
A **Model** field that points at one object in a Bucket, stored as one JSON column with its key, filename, size and content type.
_Avoid_: file, upload, blob (the stored object's type)

**Variant**:
An image made from an **Attachment** under a name its field declares, such as `thumb`, made on its first request and kept beside the original.
_Avoid_: thumbnail, conversion, rendition

**Signed URL**:
A link to an object on the **App**'s own blob route that expires, signed with `APP_KEY`.
_Avoid_: presigned URL (that is the store's own), temporary URL

**Direct upload**:
An upload the browser sends straight to the store through a URL the **App** presigned, so the bytes never pass through the **App**.
_Avoid_: presigned upload, client upload

### Jobs

**Failed job**:
A **Job** given up after its tries, kept until it is retried or forgotten: in a Postgres table on **Bun**, on its queue's failed queue for 14 days on **Cloudflare**.
_Avoid_: dead letter, dead job, errored job

**Chain**:
**Jobs** that run one after another, each dispatched only when the one before it succeeds; one given up stops the rest.
_Avoid_: pipeline, workflow, batch (a batch runs **Jobs** side by side)

**Unique job**:
A **Job** whose second dispatch with the same key is dropped while the first holds its **Lock**, until the first is done or started, or its time passes.
_Avoid_: deduplicated job, debounced job, singleton

### Coordination

**Lock**:
A **Capability** that lets one holder at a time own a key until it releases it or its time passes, with one source of truth on every **Platform** (Valkey on **Bun**).
_Avoid_: mutex, cache lock (a Lock isn't on Kv), semaphore

### Requests

**Error page**:
A **Page** at `app/routes/_404.ts`, `_500.ts` or `_503.ts` that an **App** shows for HTML requests that end in that status, in place of the **Kit**'s own.
_Avoid_: error view, fallback page, catch-all route

**Maintenance mode**:
The state of an **App** that `space down` takes down, where it answers 503 to everyone without the bypass cookie until `space up`.
_Avoid_: downtime, offline mode

**Rate limit**:
A cap on how many hits a key may make in a window, declared with `RateLimit.make` and enforced by its `hit` in code or `RateLimit.guard` in a `_middleware.ts`, over which a request gets a 429.
_Avoid_: throttle, quota

### Realtime

**Live Query**:
A **Query** declared with `refreshOn`, whose result streams to the **Page** again each time one of its **Events** fires.
_Avoid_: subscription, reactive query

**Channel**:
A named, typed stream of messages that clients subscribe to behind an `access`, which server code broadcasts to, over Effect RPC by default or SSE or WebSocket when it asks.
_Avoid_: topic (the Bus's word), room, socket

**Presence**:
Who is subscribed to a presence **Channel** right now, each shown as what its `presence` returns.
_Avoid_: online users, roster

### CLI

**Scaffold**:
The module, **Policy**, **Pages** (or **Endpoints**) and test that `space make:scaffold` writes for one new **Model** from a list of typed fields, as a starting point the App then owns.
_Avoid_: resource (a **Resource** is an infra thing), CRUD generator, boilerplate
