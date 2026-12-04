# mini-shopify

Shops that each get their own database, on the Node Platform (run by Bun). The platform keeps one database of shops (`database/platform/`); every shop's products are in a database of its own, made from the schema in `database/shop/`, on [Turso](https://turso.tech) or as local files.

```sh
pnpm dev    # shops' databases in .space/data/shops/; Observe at http://localhost:4318/
pnpm test
```

With `TURSO_ORG`, `TURSO_API_TOKEN` and `TURSO_GROUP_TOKEN` set (see `.env.example`), opening a shop creates its database in your Turso group with the [Platform API](https://docs.turso.tech/api-reference), through `@tursodatabase/api`.

How it fits together:

- **Two databases, one per kind.** `database/platform/` is opened at startup like any other. `Shop` in `infra/db.ts` has `open: "manual"`: a schema only, which `resources(manifest)` and the deploy leave alone, and whose Models and queries run on whichever shop's database the request has.
- **Models** (`modules/*/models.ts`): `Shop` lives in the platform database, keyed by its slug; `Product` in each shop's. A Model that drifts from `database/<name>/migrations/` is a type error. Selling one stays a query, `database/shop/queries/sell-product.sql`, so two sales can't both take the last in stock.
- **Seeding**: `space db:seed --db shop`, with `DB_SHOP_URL` set to a shop's database, runs `database/shop/seed.ts`, which makes products with `ProductFactory`.
- **Creating a shop** (`modules/shops/shops.ts`): `DatabaseHost.create` makes the database (`modules/shops/host.ts`, Turso or local files), and the platform database records its URL. Turso's are opened with `libsql` from `spacefn/libsql`, over HTTP, which also runs on Cloudflare; local files need the native client from `spacefn/node/runtime`. One group token opens every shop's database, so no secret is stored per shop.
- **After a shop opens**: `Shops.create` dispatches the `ShopCreated` Event (`modules/shops/events.ts`). `app/entry.ts`'s `listen` gives it two listeners: an Effect that logs, run in the request, and the `NotifyAdmin` Job (`modules/shops/jobs.ts`), queued on `Emails` (`infra/queue.ts`). The Job holds the shop as `Model.ref(Shop)`, so it reads the row again when it runs, and sends `ShopOpenedMail` (`modules/shops/mail.ts`) to `ADMIN_EMAIL` with the `Mail` Capability, which logs mail until the entry adds a driver such as `Mail.resend`. The server runs Jobs in a child process; the App lists `Emails` in its `uses`, or `App.make` doesn't type-check.
- **Opening it on demand**: `ShopDatabases` is an Effect `LayerMap` from a slug to that shop's `ShopDb` layer. It opens the database and applies the migrations the first time something needs it, and closes it after a minute without use.
- **The pages** are Effect UI components. Their queries and commands are declared in `modules/*/api.ts` and run on the server from `api.server.ts`. The storefront's name the shop (`{ shop: "acme", ... }`), and `onShop(shop, ...)` runs them on that shop's database. `app/routes/s/[shop]/_middleware.ts` turns a shop that isn't there into a 404 before its page renders.
- **Observe** (`infra/observe.ts`) is a second App in the Stack, and `Shops` lists it in its `uses`, so its requests, Queries, SQL, Jobs and logs reach the dashboard. `space dev` runs it beside the shops App; sign in with `OBSERVE_TOKEN`.
- **Tests** give each run a fresh folder of local databases (`modules/shops/shops.test.ts`), call the pages' commands as the browser does, and check that one shop's products don't show in another.

`app/` only wires: the pages and the middleware connect `modules/shops/` and `modules/catalog/`.
