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
yield * SendWelcome.dispatch({ user }, { delay: "10 minutes" });

export class ShopCreated extends Event.Class<ShopCreated>("ShopCreated")({
	shop: Model.ref(Shop),
}) {}
yield * ShopCreated.dispatch({ shop });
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
const app = yield * testApp(Storefront); // the App from infra/app.ts, on the memory Platform
const user = yield * UserFactory.create();
const exit = yield * app.actingAs(user).rpc(CreateShop, { slug: "acme", name: "Acme" });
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

**Later:** MySQL, notifications, workflows on `effect/workflow`, more Platforms.

Phases 1 to 3 come first because everything after them depends on them. Phases 4 to 7 depend only on those three, so they can run in any order. Phase 8 can start any time after phase 3.
