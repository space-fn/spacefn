# spacefn v0.12.0

spacefn v0.12.0 is an Effect-first full-stack TypeScript framework with Laravel's conventions. It deploys anywhere Alchemy does. It is the road to a stable v1. This spec gathers what the design grill decided. Terms in **bold** are defined in [GLOSSARY.md](../../GLOSSARY.md). How each area compares with Laravel PHP, Go and Rust is in [laravel-matrix.md](laravel-matrix.md).

## Principles

- **Go's explicitness plus Rust's types, never PHP's magic** ([ADR 0001](../adr/0001-explicit-and-typed-not-magic.md)).
  - What runs is listed in files the user owns: `infra/app.ts` and each App's `entry.ts`.
  - File conventions plus codegen stand in for Rust's attribute discovery. Codegen is the only hidden part.
- **Mistakes fail at build time** wherever TypeScript can catch them:
  - a Command with no `access`
  - an App that reaches a Resource it doesn't list
  - a `.params` key that isn't a path segment
  - a Model that has drifted from its migrations
- **Portable by default, locked in on purpose.** Resources, Models and migrations work on every **Platform** and dialect. A raw Alchemy resource, `schema.on("postgres", ...)` or a `.sql` query file is a visible, opt-in exception.
- spacefn is still v0, so breaking changes are fine until v1. There are no compatibility shims or converters.

## Project layout

```
infra/                 what exists, and how it deploys (the Alchemy stack)
  app.ts               the Apps; `alchemy deploy infra/app.ts`
  env.ts  db.ts  queue.ts  storage.ts  ...
app/
  routes/              Pages and Endpoints of the only App
  entry.ts             that App's services, jobs, schedule, listeners
  <app>/routes/        ...or one folder per App when there are several
  <app>/entry.ts
modules/<name>/        a domain: api.ts, api.server.ts, models, jobs, events, mail, tests
database/<name>/       migrations/, queries/*.sql, seed.ts
console/               custom `space` commands
lib/                   shared code that isn't a domain
configs/               tool config only: vite, vitest, tsconfig
```

## Infra and Apps

Resources are typed values in `infra/` ([ADR 0002](../adr/0002-infra-folder-is-the-stack.md)):

```ts
// infra/env.ts
export const Greeting = Env.string("GREETING", { default: "Hello" });
export const StripeKey = Env.secret("STRIPE_KEY");

// infra/db.ts
export const PlatformDb = Database.make("platform", { dialect: "sqlite" });

// infra/queue.ts
export const Emails = Queue.make("emails");

// infra/storage.ts
export const Uploads = Bucket.make("uploads");
```

An **App** is one deployable unit. It lists what it may use, and the types check that list ([ADR 0003](../adr/0003-apps-are-least-privilege-by-type.md)):

```ts
// infra/app.ts
export const Storefront = App.make("storefront", {
	routes: "app/storefront",
	uses: [ShopDb, Emails, StripeKey],
});
export const Mailer = App.make("mailer", { platform: Node, uses: [Emails] });
export default Stack.make("mini-shopify", { platform: Cloudflare, apps: [Storefront, Mailer] });
```

- The Stack sets the default **Platform**, and an App can override it.
- Variable values come from `.env.<stage>`. Only the Apps that list a variable receive it.
- A **Platform** (`spacefn/cloudflare`, `spacefn/node`, `spacefn/aws`) provides three things:
  - a Layer with every **Capability**
  - how each kind of Resource becomes Alchemy resources
  - the entry adapter: a Worker `fetch`, a Lambda handler or an HTTP server
- Platform SDKs are optional peer dependencies of the single `spacefn` package.

Each App's `entry.ts` lists what runs there, like Go's `bootstrap/app.go`:

```ts
export default app(manifest, {
	services: [Auth.session({ user: User })],
	jobs: [SendWelcome],
	schedule: [Schedule.dailyAt("03:00").run(Sessions.deleteExpired)],
	listen: [Listen.to(ShopCreated, [SendWelcome])],
});
```

## Request path

**Pages** are file-based routes. The binding lives in the route file itself:

```ts
// app/storefront/routes/users/[id]/[checkoutId].ts
export default Page.params({ id: FindUser, checkoutId: Schema.NumberFromString })
	.access("authenticated")
	.queries({ items: { query: ListItems, args: ($) => ({ checkout: $.params.checkoutId }) } })
	.model(Model)
	.message(Message)
	.make({ init, update, view }); // $.params.id is a User, already loaded
```

- A Query param is run by the server while it renders the page. A Schema param is decoded. If either fails, the page is a 404.
- The file's path types `.params`. Names are camelCase.
- `.access` is optional on a Page and defaults to anyone. An `authenticated` page redirects visitors who aren't logged in to the login page.
- The builder ends in a plain Effect UI `Html.component`.

**Queries** and **Commands** live in a module's `api.ts`. Each must declare `access`:

```ts
export const CreateShop = Command.make("CreateShop", {
	payload: { slug: Slug, name: Schema.NonEmptyString },
	access: "authenticated", // | "anyone" | ({ user, payload }) => Effect<boolean>
	errors: [Conflict],
});

// api.server.ts
export default Api.handle({ ListShops: () => Shops.list, CreateShop: Shops.create });
```

- Declared `errors` reach the page typed. Any other failure is a defect.
- A payload that fails its schema comes back as field errors, the 422 equivalent.
- Policies are plain functions beside the Model, called inside `access`.
- A Query that names Events in `refreshOn: [ProductSold]` re-runs in every open browser when one of them is dispatched. This goes over the Bus Capability, and `access` is checked again.
- **Endpoints** are route files for webhooks and public APIs. They take the same params and require the same `access`:
  ```ts
  export default Endpoint.post({ body: StripeEvent, access: Stripe.signed }).handle(Billing.apply);
  ```
- Middleware is folder-scoped `_middleware.ts`. Effect `HttpApi` stays the escape hatch through the entry's `routes`.

## Data

A **Model** lives in its module and belongs to one database ([ADR 0004](../adr/0004-schema-builder-migrations.md) covers migrations):

```ts
export class Shop extends Model.Class<Shop>("Shop")(
	{ id: Model.Id, slug: Slug, name: Schema.String, createdAt: Model.CreatedAt },
	{ table: "shops", db: PlatformDb },
) {
	static products = Model.hasMany(() => Product);
}

Shop.query().where(Shop.slug.eq(slug)).firstOrFail(); // NotFound when missing
Shop.query().with(Shop.products).get(); // explicit eager loading; there is no lazy loading
Shop.create({ slug, name }); // only the insert fields
export const ShopFactory = Model.factory(Shop, { definition, states: { closed: { open: false } } });
```

- It is built on `effect/sql`'s `SqlModel`.
- A relationship can't cross databases.

Migrations use the schema builder. They are timestamped and forward-only:

```ts
// database/platform/migrations/2026_12_04_120000_create_shops.ts
export default Migration.make((schema) =>
	schema.create("shops", (t) => {
		t.id();
		t.string("slug").unique();
		t.string("name");
		t.timestamps();
	}),
);
```

- Escape hatches: `schema.raw(sql)` and `schema.on("postgres", (s) => ...)`.
- `space migrate --pretend` prints the SQL.
- SQLite (D1, libSQL, `bun:sqlite`) and Postgres (Neon, Hyperdrive, Supabase) come first, then MySQL.
- Codegen replays migrations into a schema snapshot. The snapshot types `database/<name>/queries/*.sql`, using the SQLite analyzer first and otherwise a declared result Schema. It also reports any Model that has drifted from it.
- Seeders are `database/<name>/seed.ts`.

## Background work

```ts
export class SendWelcome extends Job.Class<SendWelcome>("SendWelcome")(
	{ user: Model.ref(User) },
	{ queue: Emails },
	({ user }) => Mail.send(new WelcomeMail({ user })),
) {}
yield* SendWelcome.dispatch({ user }, { delay: "10 minutes" });

export class ShopCreated extends Event.Class<ShopCreated>("ShopCreated")({
	shop: Model.ref(Shop),
}) {}
yield* ShopCreated.dispatch({ shop });
```

- Several Job types can share one queue.
- `Model.ref` stores the id and reloads the row before the handler runs. If the row is gone, the job is dropped and the drop is logged.
- A listener that is a Job runs on its queue. A listener that is a plain Effect runs inline.
- A schedule such as `Schedule.everyFiveMinutes().dispatch(CheckMonitors)` becomes the Platform's cron triggers. A timezone is converted to UTC at deploy, and `space check` warns about DST.
- Mail is a Capability with Resend, SES, Cloudflare Email and log drivers. A `Mailable` is a Schema class with a subject and an Effect UI view.

## Users and storage

- `Auth` is a Capability: `Auth.session({ user: User })`, read with `yield* Auth.user`. A Command with `access: "authenticated"` receives the user typed.
- `space make:auth` scaffolds login, register, password-reset and OAuth Pages, plus the users migration. These are the user's own files, built on today's session, Password, OAuth and Totp code.
- Cache entries are typed: `Cache.key("shops", Schema.Array(Shop), { ttl: "10 minutes" }).remember(Shops.list)`, on Kv.
- Buckets are Resources: `Uploads.put(key, file)`.

## Testing

```ts
const app = yield* testApp(Storefront); // the App from infra/app.ts, on the memory Platform
const user = yield* UserFactory.create();
const exit = yield* app.actingAs(user).rpc(CreateShop, { slug: "acme", name: "Acme" });
expect(app.mail.sent(WelcomeMail)).toHaveLength(1);
```

- Each test gets a fresh, migrated database.
- Mail and Queue are fakes, and jobs run inline by default.
- `rpc` returns the decoded `Exit`.

## CLI

| Group    | Commands                                                                                                                                        |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Run      | `space new`, `space dev` (server, worker, scheduler, Vite), `space deploy`, `space check`, `space route:list`, `space list`                     |
| Migrate  | `space migrate`, `space migrate --pretend`, `space migrate:fresh`, `space migrate --seed`                                                       |
| Generate | `space make:module`, `make:model Shop --migration --factory`, `make:migration`, `make:job`, `make:event`, `make:mail`, `make:page`, `make:auth` |

Custom commands live in `console/`. The path gives the name: `console/monitors/summary.ts` is `space monitors:summary`.

```ts
export default Console.command({
	args: Schema.Struct({ days: Schema.NumberFromString }),
	app: Admin, // optional with one App
	run: ({ days }) => Monitors.summary(days),
});
```

## Observe

**Observe** is the dashboard for traces, exceptions, logs, metrics and Jobs, like Laravel's Telescope, Pulse and Nightwatch or NestJS Observe, but self-hosted ([ADR 0013](../adr/0013-observe-is-a-self-hosted-app.md)). It is an App of your own Stack, built with spacefn's own Pages, Queries and Models, shipped as `spacefn/observe`.

```ts
// infra/observe.ts
import { Observe } from "spacefn/observe";

export const Dashboard = Observe.make({
	access: (user) => user.isAdmin, // without Auth: token: Env.secret("OBSERVE_TOKEN")
	sample: 1, // errors and slow traces are kept at any rate
	retain: { raw: "30 days", rollups: "1 year" },
});

// infra/app.ts
export const Shops = App.make("shops", { uses: [Shop, Emails, Dashboard] });
export default Stack.make("mini-shopify", { platform: Node, apps: [Shops, Dashboard] });
```

- **Reporting.** An App reports only when its `uses` lists the Observe Resource. Its `entry.ts` keeps `telemetry(manifest)`, which sends OTLP to Observe and still honours `OTEL_*` for other vendors. Observe is a plain OTLP receiver, so anything that speaks OTLP can report to it.
- **Names.** The request path, Data and Background work emit spans and metrics named after their concepts (`Page /shops/:slug`, `Query FindShop`, `Command ProductSold`, `Job SendReceipt`, `Event ShopCreated`, `Schedule 03:00`, SQL statements), with `app`, `platform` and `user.id` attributes.
- **Telemetry store.** Traces, logs and metrics go to a `TelemetryStore` Capability, which the dashboard reads through, never raw SQL:

  | Platform     | Store                                                                               |
  | ------------ | ----------------------------------------------------------------------------------- |
  | Cloudflare   | Basin: Pipelines into Iceberg tables on R2, read with Basin SQL                     |
  | Node and Bun | ClickHouse: `ClickHouse.make()`, a Docker container, or `url: Env.secret(...)`      |
  | AWS          | ClickHouse by `url`                                                                 |
  | `space dev`  | an embedded SQLite file: everything captured, unsampled, linked from the dev server |

- **State.** What changes, such as an **Exception group**'s status (open, resolved, ignored), counts and first and last seen, lives in a Database Resource that Observe owns. Exceptions are grouped there on arrival, so they are live even while Basin flushes in batches.
- **Retention.** Everything is sampled by default; errors and slow traces are always kept. Raw data is kept 30 days (a ClickHouse TTL, Basin snapshot expiry) and metric rollups 1 year.
- **Browser exceptions.** A Page's client-side failures reach Observe through an Endpoint on the Observe App, tagged `client`, when the App uses it.
- **Screens.** Overview (rate, errors, p50/p95/p99 per App); Requests with each trace as a waterfall; Exceptions; Queries (slow SQL, N+1); Jobs (throughput, failures, retries, failed payloads); Schedule runs; Mail previews (dev only); Logs linked to traces; Metrics, built-in and your own `Metric`s; Features, read-only.

## Toolbox

Small conveniences Laravel has, each on what Effect already ships.

- **HTTP fake.** `testApp(Shops, { http: Http.fake({ "api.stripe.com/*": Http.json({ ... }) }) })`, then `app.http.assertSent((req) => ...)`. A request no fake matches fails the test.
- **Features.** `const NewCheckout = Feature.make("new-checkout", { for: User, resolve: (user) => ... })`, checked with `yield* Feature.active(NewCheckout, user)`. A value is resolved once per user and stored on the Kv Capability; `space feature:activate` and `feature:deactivate` change it.
- **API tokens.** `Auth.token({ user: User, abilities: ["orders:read", "orders:write"] })` issues personal access tokens, stored hashed in the users database. An Endpoint requires one with `access: Auth.can("orders:read")`; a Bearer token is accepted beside the session. No OAuth server.
- **Encryption.** A Model field of `Crypt.encrypted(Schema.String)` is stored AES-GCM encrypted (`effect/crypto`) with `Env.secret("APP_KEY")`, and read with `APP_PREVIOUS_KEYS` while keys rotate. `Crypt.encrypt` and `Crypt.decrypt` cover other values; `space key:generate` makes a key.
- **Live validation.** A form bound to a Command checks its payload Schema in the browser on blur. `Command.make(name, { ..., precheck: true })` also lets it ask the server, debounced, to run validation only (such as "email taken"), never the handler.
- **Health.** Every App answers `GET /up` with 200. `GET /up?deep` pings each Resource it uses and answers 503 when one fails. Each Platform's health checks point at it.
- **Resilience.** `Cache.key(name, schema, { persisted: true })` keeps a cache across restarts, and `Http.client({ breaker: { failures: 5, reset: "30 seconds" } })` adds a circuit breaker whose state is a metric in Observe.

## Kit

The **Kit** is a styled set of components for SaaS dashboards. It's one markup and CSS contract drawn by two renderers ([ADR 0014](../adr/0014-ui-kit-one-markup-contract.md)).

```ts
// app/routes/shops/index.ts
view: (h, model) =>
	Ui.shell(h, { nav, user: model.user }).children(
		Ui.table(h, ListShops, {
			columns: { name: "Name", plan: (shop) => Ui.badge(h, {}).children(shop.plan) },
		}),
		Ui.button(h, { variant: "outline" }).attrs(Ui.openDialog("new-shop")).children("New shop"),
		Ui.dialog(h, { id: "new-shop", title: "New shop" }).children(Ui.form(h, CreateShop)),
	),
```

- **Contract.**
  - Classes are `ui-<name>` and `ui-<name>-<part>`.
  - Variants and sizes go in `data-variant` and `data-size`, left off for the default.
  - CSS uses the layers `ui.fonts, ui.theme, ui.base, ui.components, ui.utilities`. App CSS stays unlayered, so it always wins.
- **Renderers.**
  - `spacefn/ui/kit` is the primary API. It has Effect UI builders for Pages, and each returns the `h` builder, so `.on`, `.attrs` and `.children` keep chaining.
  - `spacefn/ui/html` has `html` helpers plus `defineUi()` for Datastar pages such as landing pages.
  - A test holds both renderers to the same markup.
- **Behaviour.** The platform comes first: `<dialog>`, `popover`, invoker commands, `interestfor`, `<select>` and `:user-invalid`. So a dialog, popover or tooltip needs no Model state.
  - Where the platform has nothing (combobox, calendar, date picker, menus, carousel, sortable), Pages use `effect/ui/kit`.
  - The Datastar renderer uses delegated client scripts (its combobox draws only the rows in view from 150 matches); a Page's browser entry uses only `defineGestures()`, for a drawer's drag, resizable handles, the select's list (searchable from 10 options, virtual from 150) and `autoGrow` textareas.
  - A component takes `open` and a message when a Page needs control.
- **Theme.**
  - Each App has its own user-owned `theme.css` (`app/theme.css`, or `app/<app>/theme.css` in a Stack of several Apps), holding only tokens: `light-dark()` pairs with shadcn names, radius, fonts and `--spacing`.
  - The scheme follows the system, and `themeToggle` pins it with `<meta name="color-scheme">`.
  - `space make:theme --from <tweakcn url>` rewrites an App's file. The Kit's built-in default is shadcn's neutral theme, so an App with no tokens of its own still looks finished.
- **Components.**
  - Forms: field, input group, OTP, select, combobox, checkbox, radio group, switch, slider, toggle, toggle group, calendar and date picker.
  - Overlays: dialog, alert dialog, sheet, drawer, popover, hover card, tooltip, menu, dropdown, context menu, menubar and command.
  - Navigation: sidebar, rail, breadcrumb, tabs, page tabs, navigation menu and pagination.
  - Display: card, item, table, badge, alert, avatar, empty, skeleton, spinner, progress, kbd, separator, accordion, collapsible, carousel, tree, resizable, scroll area, aspect ratio, prose (typography), code block and toast.
  - Data: `chart` (bar, line and area as SVG on `--chart-1..5`, with a data table for screen readers) and `trace` (a span waterfall).
- **Schema blocks.**
  - `Ui.form(h, Command)` draws fields from the payload Schema, shows typed field errors and runs `precheck` on blur. Any field can be overridden.
  - `Ui.table(h, Query, { columns })`:
    - types its columns from the result;
    - sorts, filters and paginates on the server through the payload;
    - re-renders on `refreshOn`.
  - `Ui.shell(h, { nav, user })` draws the sidebar, top bar, breadcrumbs, the account menu, a ⌘K palette of the App's Pages, and toasts, which a Command result can flash.
- **Icons.** Lucide names are typed (`Ui.icon("loader")`) and tree-shaken.
- **Showcase.** `space dev` serves every component at `/ui`, in both schemes.

## Editor

The VS Code extension (`packages/vscode-spacefn`) knows the same words as the framework.

- **Datastar checks only Datastar.**
  - A plain `data-foo` is an ordinary HTML data attribute and is never flagged, including the Kit's `data-variant` and `data-size`.
  - An attribute with Datastar syntax (a `:` key or `__` modifiers) is checked.
  - A name one or two edits from a plugin (`data-shwo`) gets a hint and a quick fix.
  - `spacefn.datastar.validate` is `"datastar-only"` (the default), `"strict"` or `"off"`.
- **Datastar help.**
  - Plugins and modifiers have hover docs.
  - `$signal` completes from the template's `data-signals` and `data-bind`.
  - An undeclared `$signal` is flagged unless a `${…}` hole could declare it.
- **Kit.**
  - `ui-<name>` classes and their `data-variant` and `data-size` values complete and hover, both in `html` templates and in Effect UI builders (`.class("…")`, `.attr("data-variant", …)`).
  - Theme tokens complete from the Kit's defaults and the App's `theme.css`.
  - `light-dark()` pairs show both colour swatches.
- **CLI.**
  - Commands run `space` through the project's package manager, never `npx`.
  - Commands cover `make:*` (with a name prompt), `migrate` (`--pretend`, `fresh`, `--seed`), `route:list` and `make:theme`.
  - The extension activates on `infra/app.ts`.
- **Navigation.**
  - Go to definition works from `AppRoute.X` or an `href` path to its Page, from a Query or Command to its handler in `api.server.ts`, and from `Model.ref`, a Job or an Event to its declaration.
  - Migration files get a "Pretend · Run" CodeLens.
  - Pages and Queries get an "Open in Observe" CodeLens.

## Phases

Each phase ports the examples (the starters and mini-shopify), updates the docs and the template, and passes `pnpm check` and `pnpm test` before the next one starts.

1. **Infra and Apps.**
   - Add `infra/` with Resources, `App.make`, `Stack.make` and `infra/env.ts`.
   - Make `infra/app.ts` the stack.
   - Remove the codegen for `app/queues`, `app/crons` and `app/db/*/config.json`, and remove `configs/infra.ts`.
   - Add the least-privilege type check.
   - Keep today's Cloudflare and Bun code, moved behind the Platform interface as `spacefn/cloudflare` and `spacefn/node`.
2. **Request path.**
   - Add the `Page` builder with `.params` binding and `.access`.
   - Add `Api.handle` and required `access`/`errors` on Queries and Commands, with field errors.
   - Add `Endpoint`.
   - Support `app/<app>/routes/`.
3. **Data.**
   - Add the schema builder, starting with the SQLite dialect.
   - Have codegen build the schema snapshot that types `.sql` files and checks for drift.
   - Add `Model.Class`, relationships, factories and seeders.
   - Rewrite the examples' migrations.
4. **Background work.**
   - Add the `jobs`, `schedule` and `listen` wiring in `entry.ts`.
   - Add `Job.Class` with `Model.ref`, `Event.Class` and `Schedule`.
   - Add the Mail Capability and Mailables.
5. **Users.** Add the `Auth` Capability, `space make:auth` and policies used in `access`.
6. **Testing.** Add `testApp(App)`, `actingAs`, the decoded `rpc`, the Mail and Queue fakes, and a fresh database for each test.
   - The existing tests move along with each earlier phase. This phase adds the new helpers.
7. **CLI.** Add the `make:*` generators, `console/`, `route:list`, and `migrate --pretend`, `:fresh` and `--seed`.
8. **Reach.**
   - Add the Postgres dialect.
   - Add the Node server Platform in Docker, which covers Fly, Railway, Hetzner and Kubernetes.
   - Add the AWS Lambda Platform.
   - Add Bucket and typed Cache.
   - Add real-time `refreshOn`.

9. **Observe.**
   - Add `Observe.make`, the Observe App and `spacefn/observe`, reporting through `uses`.
   - Name spans and metrics after Pages, Queries, Commands, Endpoints, Jobs, Events, Schedule and SQL.
   - Add the `TelemetryStore` Capability on Basin, ClickHouse (`ClickHouse.make`) and SQLite for `space dev`.
   - Add the dashboard screens, Exception groups, retention, sampling, access and browser exceptions.
10. **Toolbox.** Add `Http.fake`, `Feature`, `Auth.token`, `Crypt`, live validation with `precheck`, `/up`, persisted caches and circuit breakers.
11. **Kit.**
    - Add the stylesheet with shadcn's neutral default, each App's `theme.css` and `space make:theme`.
    - Add the `spacefn/ui/kit` builders on the platform and `effect/ui/kit`.
    - Add the `spacefn/ui/html` helpers with `defineUi()`, and the parity test.
    - Add `Ui.form`, `Ui.table` and `Ui.shell`, icons and the `/ui` showcase.
    - Move Observe's screens onto the Kit.
12. **Editor.**
    - Narrow the Datastar checks, with the setting and typo fixes.
    - Add Datastar hover and signal checks, Kit and Theme completion, and the CLI commands without `npx`.
    - Add go to definition, the migration and Observe CodeLenses, and refresh the README.

**Later:** MySQL, notifications and Observe alerts, workflows on `effect/workflow`, search, presence channels, AI and MCP tools from Commands, a live tail and browser traces in Observe, toggling Features from Observe, a Routes view and theme editor in VS Code, a chat Kit (messages, attachments), more Platforms.

Phases 1 to 3 come first because everything after them depends on them. Phases 4 to 7 depend only on those three, so they can run in any order. Phase 8 can start any time after phase 3. Phases 9, 10 and 11 follow phase 8 and can run side by side. The circuit breaker metric links 9 and 10. Phase 11 picks up `precheck` from 10 and Observe's screens from 9 once they land. Phase 12 follows 11, except its narrower Datastar checks, which can land any time.
