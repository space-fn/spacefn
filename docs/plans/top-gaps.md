# Plan: closing the top gaps

This plan covers the ten roadmap items in [the feature audit](../audits/feature-completeness.md), in the audit's order. Each gap has:

- the problem, with a pointer to the code
- the proposed API
- the files it touches
- how it behaves on each platform
- tests, docs and generators
- **questions to settle before building**
- a size estimate, counted in PRs (commits of 2–3 minutes each)

The parallel plan is at the end.

Paths are relative to `packages/spacefn/src` unless they start with `packages/` or `docs/`.

**Every API here is type-checked ([ADR 0029](../adr/0029-names-are-declared-once.md)).** No public API takes a free-form string name or key. A name is declared once as a value and passed around, or typed as a literal union of what was declared. Wave 1 starts with one PR for the existing APIs: `Ability` and `Role` fall back to `never` until registered, and `SignedToken` purposes become declared values. `rateLimit` moves to `RateLimit.make` in gap 9. Kv keys, Bus topics and Blob keys stay strings.

---

## 1. ORM: many-to-many, pagination, scopes, soft deletes, upsert

**Today.**

- `db/model/query.ts` (208 lines) has `where`, `orderBy`, `limit`, `offset`, `with`, `first`, `firstOrFail`, `get` and `count`.
- `db/model/relation.ts` has only `hasMany`, `hasOne` and `belongsTo`. Each loads with one `IN (...)` query.
- Writes are per instance only: `create`, `update` and `delete` in `model.ts`. There is no bulk update, no upsert and no aggregates other than `count`.

**Proposed API.**

```ts
class Product extends Model.Class<Product>("Product")({ ... }, { table: "products", db: ShopDb, softDeletes: true }) {
  static readonly tags = Model.belongsToMany(() => Tag, { pivot: "product_tags" }); // productId, tagId by default
  static readonly published = (q: Query<typeof Product>) => q.where(Product.publishedAt.isNotNull()); // a scope is a plain function
}

yield* Product.query().pipe(Product.published).with(Product.tags).paginate({ page: 2, perPage: 20 });
// → { items, page, perPage, total, pages }

yield* Product.tags.attach(product, [tagId]); // also detach and sync
yield* Product.upsert({ sku, name, price }, { on: [Product.sku] }); // ON CONFLICT (sku) DO UPDATE … RETURNING *
yield* Product.query().where(...).update({ price: 0 }); // also .delete(); one statement each
yield* Product.query().sum(Product.price); // also min, max, avg, exists, pluck
Product.query().chunk(500); // a Stream of row batches, keyset-paged by primary key

// Soft deletes: delete() sets deletedAt, query() hides deleted rows,
// .withTrashed() and .onlyTrashed() show them, and product.restore() and product.forceDelete() exist.
```

**Files.**

- `db/model/relation.ts`: `BelongsToMany` and its `Loaded` type.
- `db/model/query.ts`:
  - pivot loading: one join query per `.with`
  - `pipe`, `paginate`, `chunk`, aggregates, bulk `update` and `delete`
  - the soft-delete filter
- `db/model/model.ts`: `upsert`, `restore`, `forceDelete`, the `softDeletes` option, and its drift check: the table must have `deleted_at`.
- The drift types: a `belongsToMany` pivot table that no migration creates is a type error, as a missing table is today.

**Platforms.** Everything is plain SQL that SQLite, D1, libSQL, PGlite and Postgres all accept (`ON CONFLICT … DO UPDATE` and `RETURNING`). Nothing depends on the platform.

**Tests, docs and generators.**

- `test/db/model/*.test.ts` against SQLite and PGlite.
- `6-guides/5-database.md`: new sections on Relationships, Pagination, Scopes and Soft deletes.
- Generators:
  - `make:model --soft-deletes` adds the column to the migration.
  - `make:migration --pivot product tag` writes the pivot table.
- Observe's N+1 detector should recognise the pivot query.

**Settled** in the grill, and recorded in [ADR 0019](../adr/0019-orm-depth.md) and the Data terms in [GLOSSARY.md](../../GLOSSARY.md).

1. Scopes are plain functions applied with `.pipe`. There is no named-scope registry.
2. `paginate` is offset only and returns `{ rows, total, page, perPage, pages }`. Keyset paging stays inside `chunk`.
3. Soft deletes are the only Default scope. Apps can't declare their own.
4. A Pivot's name is required, and it holds no extra columns. Its table name and keys are literals checked against the generated tables.
5. `sync` inserts with `ON CONFLICT DO NOTHING`, then deletes with `NOT IN`. `make:migration --pivot` writes the unique index on the two keys.
6. The existing relation keys become literals typed against each Model's fields.
7. The soft-delete field is fixed as `deletedAt`, and both the field and the column are drift-checked. `restore()` returns the Model and `forceDelete()` returns void. Relations loaded with `.with` respect the related Model's soft deletes, and deleting a parent never cascades.
8. Bulk `update` and `delete` are one statement each and return the count of rows changed. `update` also sets `updatedAt`, and `delete` soft-deletes on a soft-deleting Model.
9. `upsert` takes Column refs for `on` and the optional `update`. On a conflict it updates every given field except the `on` keys and `createdAt`.
10. A custom `orderBy` with `chunk` is a defect.
11. The aggregates are `sum`, `min`, `max`, `avg`, `exists` and `pluck`. `whereHas` and `updateOrCreate` are out.

**Size.** About 5 PRs, each landing on its own:

1. many-to-many
2. pagination with `pipe` scopes
3. aggregates, bulk update and delete, and `chunk`
4. upsert
5. soft deletes

**Status.** Done in wave 1.

---

## 2. Mail: SMTP, SES and Cloudflare drivers, attachments, queued sends, receiving

**Today.**

- `services/mail.ts` (354 lines) has `MailMessage { to, from, subject, html, text, idempotencyKey }` and no attachments.
- The drivers are `Mail.resend`, `Mail.log` and `Mail.platform`, which fails with a message.
- `Mail.send` runs inline, during the request.

**Proposed API.**

```ts
// entry.ts services, after platform(manifest)
Mail.smtp({ host, port, user: Config.redacted("SMTP_USER"), password: Config.redacted("SMTP_PASSWORD") }) // Node and Bun
Mail.ses(Mailer)   // any platform: SES v2 over fetch with SigV4
Mail.cloudflare(Mailer)   // Workers only: the send_email binding

// A Mailable gains attachments
attachments: (mail) => [Mail.attach({ filename: "invoice.pdf", content: bytes, contentType: "application/pdf" })]
//   or, read lazily from a Bucket: Mail.attachFrom(Invoices, key)

// Queued: a built-in Job that carries the encoded Mailable
export const SendMail = Mail.job({ queue: Emails, mailables: [WelcomeMail, InvoiceMail] });
yield* SendMail.send(new WelcomeMail({ ... }));   // list SendMail in the entry's jobs
```

**Files.**

- Split `services/mail.ts` into `services/mail/` with `index.ts`, `render.ts`, `resend.ts`, `smtp.ts`, `ses.ts` and `cloudflare.ts`.
- The platforms:
  - `infra/cloudflare.ts`: the `send_email` binding when the driver needs it.
  - `infra/aws.ts`: `ses:SendEmail` on the Function's role.
- Observe's mail preview should list the attachments.

**Platforms.**

| Driver     | Cloudflare                | Node and Bun             | AWS                   |
| ---------- | ------------------------- | ------------------------ | --------------------- |
| resend     | ✓                         | ✓                        | ✓                     |
| ses        | ✓ (fetch + SigV4)         | ✓                        | ✓ (IAM role, no keys) |
| smtp       | ✗: a clear error at build | ✓ (`node:net` and `tls`) | ✓                     |
| cloudflare | ✓ (Email Service)         | ✗                        | ✗                     |

**Tests, docs and generators.**

- Unit tests for each driver against a fake HTTP client or a fake SMTP server (`smtp-server` as a dev dependency, or a small socket stub).
- `6-guides/6-services.md`: the Mail section.
- `make:mail --queued`.

**Settled** in the grill, and recorded in [ADR 0020](../adr/0020-mail-sending-and-receiving.md) and the Mail terms in [GLOSSARY.md](../../GLOSSARY.md).

1. We write our own SMTP client (STARTTLS, AUTH PLAIN and LOGIN) and one `mime.ts`, which SMTP and SES raw sends share. There is no `nodemailer`.
2. `Mail.cloudflare` uses Cloudflare's Email Service, which sends to any address. Alchemy has the binding and a local simulator.
3. Sending from the App's domain is a Resource, the **Mailer**: `Mail.sender({ domain })` in `infra/`. On Cloudflare it is a SendingSubdomain plus the `send_email` binding. On AWS it is an SES identity plus `ses:SendRawEmail` on the role. Resend and SMTP need none.
4. Queued mail is `Mail.job({ queue, mailables })`. Its idempotency key defaults to the queue message's id.
5. Each driver declares its own maximum attachment size, checked at render. A mail over it fails with a `MailError` that names the file and the limit.
6. Mailables gain `cc`, `bcc` and `replyTo`, with the same address check as `to`.

**Receiving.**

```ts
// infra/
export const Support = Mail.inbox("support", {
  domain: "in.example.com",
  addresses: ["support@in.example.com"],
});
// the module
export const SupportHandler = Support.handle((mail) =>
  mail.auth.dmarc === "pass" ? Tickets.open(mail) : mail.reject("Unverified sender"),
);
// the entry: inboxes: [SupportHandler]
```

7. The framework provides receiving, and a mailbox app (threads, labels, a UI) is an example built on it.
8. An **Inbox** is a Resource listed in the App's resources. Its handler is listed in the entry's `inboxes`. On Cloudflare it is an Email Routing rule to the Worker, plus an `email` handler in `cloudflare/worker.ts`.
9. Received mail is parsed with `postal-mime` and gives `{ from, to, subject, text, html, attachments, messageId, inReplyTo, references, headers, auth }`, a lazy `raw` stream, and `reply(mailable)`, `forward(address)` and `reject(reason)`. Heavy work goes to a Job.
10. The platforms:
    - Cloudflare receives natively.
    - AWS uses an SES receipt rule that writes to S3 and invokes the Lambda. In a region without SES receiving, the build fails clearly.
    - In `space dev`, Observe has a form that sends a test mail to the handler.
    - Node and Bun are deferred to a raw-MIME webhook Endpoint.
11. An Inbox needs its own subdomain. The build refuses the zone apex without `apex: true`, since Email Routing takes over the MX records.
12. The original bytes are saved to the Inbox's Bucket before the handler runs. A handler failure is recorded in Observe and never bounces the mail.
13. `reply` always goes through the Mailer, never Cloudflare's native reply.
14. `mail.auth` holds `{ spf, dkim, dmarc }` from `Authentication-Results`.

**Size.** About 7 PRs. PRs 2–4 can run in parallel after PR 1, and PR 7 waits for PR 6.

1. The MIME builder, attachments, and `cc`, `bcc` and `replyTo`, with Resend sending them
2. The Mailer Resource and SES
3. SMTP
4. `Mail.cloudflare`
5. `Mail.job`
6. The Inbox on Cloudflare, with `postal-mime` and Observe's test form
7. The Inbox on AWS

**Status.** Done. Sending (PRs 1–5) went in wave 1, the Inbox (PRs 6 and 7) in wave 3. The Inbox hasn't been tried in a real deploy yet.

---

## 3. Notifications

**Today.** Nothing. Apps send a Mailable by hand.

**Proposed API.**

```ts
export class InvoicePaid extends Notification.Class<InvoicePaid>("InvoicePaid")(
  { invoice: Invoice.ref },
  {
    via: (n, to) => ["mail", "database"],
    mail: (n, to) => new InvoicePaidMail({ to: to.email, invoice: n.invoice }),
    database: (n) => ({
      title: `Invoice ${n.invoice.number} paid`,
      url: `/invoices/${n.invoice.id}`,
    }),
    webhook: (n) => ({ url: Config.string("SLACK_WEBHOOK"), body: { text: "..." } }),
  },
) {}

yield * Notify.send(user, new InvoicePaid({ invoice })); // queued through a Job by default
yield * Notifications.unread(user); // also markRead(id) and markAllRead(user)
```

- The database channel writes to a `notifications` table: `id`, `notifiable_id`, `type`, `data` (JSON), `read_at` and `created_at`.
- `make:notification --table` writes that migration.
- The app names its database on the job: `Notify.job({ queue, notifications, database: MainDb })`.
- Each send publishes the Event `notification:<userId>`, so a bell Page's **Live Query** refreshes with no channel code. That is a spacefn-only touch.

**Files.**

- New: `notifications/notification.ts`, `notifications/channels/*.ts` and `infra/make/notification.ts`.
- Changed: the `spacefn` exports, and a `testApp` fake with `Notify.sent()`.

**Platforms.** No difference: it builds on Mail, Job, the HttpClient and the Database.

**Settled** in the grill, and recorded in [ADR 0021](../adr/0021-notifications.md) and the Notifications terms in [GLOSSARY.md](../../GLOSSARY.md).

1. The words are **Notification**, **Delivery** (`mail`, `database`, `webhook`) and **Recipient**. "Channel" is left for gap 10.
2. Any Model can be a Recipient. `for: User` types `to`, and the table stores `recipient_type` and `recipient_id`.
3. Notifications are queued by default through `Notify.job({ queue, notifications, database? })`. `Notify.send` dispatches after the transaction commits, and `Notify.sendNow` sends inline. `database` is required only when a listed Notification uses the `database` Delivery.
4. Each Delivery is dispatched on its own. Mail is keyed `<notification id>/mail`, and the database row by the notification id.
5. There is one generic `webhook` Delivery, `{ url, body, headers? }`, and no Slack helpers.
6. Preferences are the app's job, inside `via(n, to)`.
7. A stored notification has the Kit bell's item shape. The reads are `Notifications.unread(to)`, `list(to, { page })` (a Paginated result), `markRead(id)` and `markAllRead(to)`.
8. Live Queries get per-user topics: `refreshOn: ({ user }) => [Notifications.topic(user)]`.
9. A Notification whose `Model.ref` row is gone is dropped, as Jobs already do.
10. `Notifications.prune({ olderThan })` deletes read rows and is scheduled by the app.
11. The test fake is `Notify.memory`, with `NotifyOutbox.sent`.
12. A real-time toast waits for gap 10.

**Size.** About 4 PRs. It does **not** depend on gap 2, because the mail Delivery calls `Mail.send` inside its own Job run. `list` needs gap 1's `paginate`.

1. `refreshOn` with per-user topics
2. The Notification class, `Notify.job`, the mail and database Deliveries, the reads, and `make:notification --table`
3. The webhook Delivery
4. `Notify.memory` and the docs

**Status.** Done in wave 1. `Notifications.list`, paged through `paginate`, followed the ORM.

---

## 4. Atomic writes on D1

**Today.** `ShopDb.transaction` dies with `DB_TRANSACTION` on D1 (`db/database.ts:340`). The hint points to `RETURNING`, the Durable Object driver or Postgres. D1 is the default database on Cloudflare.

**Proposed API, in two parts.**

1. **A `batch` that works everywhere.** It runs in one transaction on SQLite and Postgres. On D1 it uses `d1.batch()`, which is atomic.

   ```ts
   const [order] =
     yield *
     ShopDb.batch((b) => [
       b(Order.insert({ productId, quantity })), // statement builders: they don't run yet
       b(ShopDb.takeStock.statement({ productId, quantity })), // a .sql query whose WHERE checks stock
     ]);
   ```

   - A statement can't read the result of the one before it. The docs show the "conditional write" pattern for that: `UPDATE … WHERE qty >= ?` plus a `RETURNING` check, and a failure rolls the batch back.
   - Models gain `insert`, `updateWhere` and `deleteWhere` statement builders. Every generated query gains `.statement(params)`.

2. **`transaction` disappears from the type on D1.** `space gen` knows each database's driver from `infra/app.ts`. A D1 database class leaves `transaction` out, so calling it is a type error with a JSDoc hint. That beats a runtime defect, and it fits ADR 0001.

**Files.** `db/database.ts`, the D1 connection in the Cloudflare runtime, the `space gen` database codegen, `db/model/model.ts` (the statement builders), and `6-guides/5-database.md` (a "Writes that must be atomic" section).

**Settled** in the grill, and recorded in [ADR 0022](../adr/0022-atomic-writes-on-d1.md) and the Atomic write term in [GLOSSARY.md](../../GLOSSARY.md). These replace the sketch above.

1. The call is `ShopDb.atomic([...])`, the name the connection already uses (`db/connection.ts:24`). "Batch" is left for the Job batches deferred from gap 7.
2. Statements are plain values: `Statement.insert(Order, input)`, `Statement.update(query, set)`, `Statement.delete(query)`, `Statement.upsert(Model, input, { on })`, and `ShopDb.takeStock.statement(params)`. They behave like the Model methods they mirror.
3. `atomic` gives a tuple typed per statement: rows for `RETURNING` or a query file that returns rows, and a count otherwise.
4. Guards are `CHECK` constraints, which fail as a typed `ConstraintError`. A guard that matches zero rows doesn't roll a D1 batch back.
5. `space gen` writes a D1 database class without `transaction`. The plan's Q1 can't happen: the manifest resolves each database's driver per Platform, and a Cloudflare database is D1 in `space dev` too.
6. Switching to the Durable Object driver is covered in the docs only.
7. Jobs dispatched with `atomic` follow no new rule: dispatch after it succeeds.

**Size.** 3 PRs:

1. A public `atomic` that returns results, with `Statement.*` and `.statement(params)`. `Statement.update` and `Statement.delete` follow gap 1's PR 3.
2. `transaction` removed from D1 classes in `space gen`
3. The "Writes that must be atomic" docs

**Status.** Done. `atomic`, `Statement.insert`, `.statement(params)`, the D1 class without `transaction` and the docs landed first; `Statement.update`, `Statement.delete` and `Statement.upsert` followed the ORM's bulk writes and upsert.

---

## 5. Roles and policies

**Today.**

- `Access` (`ui/access.ts:61`) is `"anyone"`, `"authenticated"`, `{ authenticated: policy }` or a bare policy function.
- `http/access.ts` checks it.
- API tokens have typed `abilities` through `Register`, and `Auth.can(ability)` gates on them.
- `testApp.actingAs(user)` exists.
- There are no roles and no reusable per-Model policies, so every handler writes its own check.

**API.**

```ts
// modules/posts/policies.ts
export const PostPolicy = Policy.for(Post, {
  before: ({ user }) => (Role.has(user, "admin") ? true : undefined), // undefined falls through
  view:   ({ user, model }) => model.published || model.authorId === user.id,
  update: ({ user, model }) => model.authorId === user.id || Role.has(user, "editor"),
  delete: ({ user, model }) => model.authorId === user.id,
});

// On a Command: loads the Model from the payload (no row is a 404), then checks
access: { authenticated: PostPolicy.can("update", ({ payload }) => Post.find(payload.id)) },
// On a Page, the params are loaded already
access: { authenticated: PostPolicy.can("update", ({ params }) => params.post) },
// In a handler
yield* PostPolicy.authorize("update", user, post); // Forbidden
const canEdit = yield* PostPolicy.allows("update", user, post);

// A Check that isn't about a Model: no Gates
access: { authenticated: ({ user }) => Effect.succeed(Role.has(user, "admin")) },

// Roles are typed like abilities
declare module "spacefn/ui" { interface Register { roles: "admin" | "editor" } }
```

**Settled** in the grill, and recorded in [ADR 0023](../adr/0023-roles-and-policies.md) and the Authorization terms in [GLOSSARY.md](../../GLOSSARY.md).

1. **Words.**
   - A **Policy** is the per-Model rule set, `Policy.for(Post, {...})`.
   - Today's `Policy` function type is renamed **Check**, with no alias, since spacefn is still 0.x.
   - A Policy's keys are **Actions**, not Abilities. Ability stays the API token's word.
2. **Roles** are a JSON `roles` column on `users`, written by `make:auth` and typed by `Register.roles`. `Role.has(user, role)` checks one.
   - Per-team roles belong to the App's own membership Model (ADR 0019), and Policy rules read them. The docs show that recipe.
   - There's no `user_roles` table.
3. **Roles grant nothing on their own.** There's no `Role.grants`, so Policies are the one permission layer. A rule that should respect a token's scope calls `Auth.can` itself.
4. **`before`** is optional and returns `true` (allow), `false` (deny) or `undefined` (fall through to the Action).
5. **Rules** get `({ user, model })` and return `boolean | Effect<boolean>`.
   - `user` is always set; with nobody signed in, the answer is deny.
   - An Action the Policy doesn't declare is a type error.
   - Content guests can see uses `"anyone"` and filters in its query.
6. **`can(action, loader)`** returns a Check, so it plugs into `Access` as it is. The loader returns the Model or an `Option`, and no row is a 404.
   - The Model isn't handed to the handler, so a Command loads it twice.
   - Pages pass `params.<model>`, which is already loaded.
7. **`authorize`** fails with the existing `Forbidden`, and **`allows`** gives `Effect<boolean>`.
   - Both run on the server only.
   - A Page that hides a button gets the flag in its Query result. There's no client-side Policy.
8. **No Gates.** A check that isn't about a Model is a plain Check in `access`.
9. Policies live in `modules/<module>/policies.ts`. `make:policy Post` writes one with `view`, `create`, `update` and `delete` stubbed.
10. **No `space check` warning.** "Writes the Model" can't be detected reliably.
11. **Testing:** `actingAs` gets no `{ roles }` option. Roles come from the user row, so a test creates a user with `roles: ["admin"]`. The testing docs show `allows` examples.

**Files.**

- New: `auth/policy.ts`, `auth/role.ts` and `infra/make/policy.ts`.
- Changed:
  - `ui/access.ts` (`Check`, `Register.roles`), `ui.ts` and `auth/auth.ts` (the rename)
  - The `make:auth` templates (a `roles` column, a JSON array that defaults to `[]`)
  - `6-guides/8-auth.md` (Authorization) and the testing guide

**Platforms.** None. It's pure application logic.

**Size and PR order.** 3 PRs:

1. Rename `Policy` to `Check`, and add `Policy.for` with `can`, `authorize` and `allows`.
2. `Role`, `Register.roles`, and the `make:auth` `roles` column.
3. `make:policy`, and the Authorization and testing docs.

**Status.** Done in wave 1.

---

## 6. Storage: signed URLs, streaming uploads, attachments, image variants

**Today.**

- `services/bucket.ts` and `blob.ts` have `put`, `get`, `delete`, `list` and a safe `download` response.
- `BlobObject.body` is a whole `Uint8Array`, so every read holds the object in memory.
- `http/multipart.ts` buffers each file in memory through `request.formData()`, up to `maxBytes`.
- There are no signed URLs, no direct uploads and no image handling.
- Already available:
  - Alchemy's R2 has `PresignPutObject`, `PresignGetObject` and `S3Credentials`. They mint a scoped token when deployed and use the local S3 endpoint under `alchemy dev`.
  - Alchemy has an Images binding.
  - `AfterCommit` and `APP_KEY` exist.

**API.**

```ts
// infra/storage.ts
export const Uploads = Bucket.make("uploads", { directUploads: true });

// A Signed URL: the App's own route, signed with APP_KEY
const url = yield * Uploads.signedUrl(key, { expiresIn: "15 minutes" });
// A Direct upload: a presigned PUT with Content-Type and Content-Length signed in
const { url, headers } = yield * Uploads.presignUpload(key, { contentType, size });
// Streaming
yield * Uploads.put(key, stream, { size, contentType });
const { stream, size, contentType } = yield * Uploads.open(key);

// An Attachment column
avatar: (Attachment.field(Uploads, {
  types: ["image/png", "image/jpeg", "image/webp"],
  maxBytes: 5 * MiB,
  visibility: "public",
  variants: { thumb: { width: 128, height: 128, fit: "cover" } },
}),
  yield * user.update({ avatar: yield * Attachment.store(file) })); // checks types, size, magic bytes
yield * user.update({ avatar: yield * Attachment.fromUpload(key) }); // after a Direct upload
user.avatar.url("thumb"); // a typed Variant name, made on first request
```

**Settled** in the grill, and recorded in [ADR 0024](../adr/0024-storage-urls-and-attachments.md) and the Storage terms in [GLOSSARY.md](../../GLOSSARY.md).

1. **Words:** Attachment, Variant, Signed URL and Direct upload.
2. **A Signed URL is always the App's route,** `/_space/blob/:bucket/*?sig=…`, signed with `APP_KEY`.
   - It streams on Cloudflare, Node and Bun.
   - On AWS it answers with a 302 to a short-lived S3 presigned GET, because of Lambda's 6 MB response limit.
3. **Direct uploads exist in v1 on every Platform.**
   - `presignUpload(key, { contentType, size })` gives `{ url, headers }` for a PUT.
   - R2 and S3 presign natively. Node's disk driver uses an app-signed PUT route.
   - There's no POST form policy.
4. **Direct uploads are opted into per Bucket:** `Bucket.make(name, { directUploads: true })` adds the S3 credentials binding and a CORS rule for the Apps' origins. Without it, `presignUpload` is a type error.
5. **Streaming.**
   - `put` also takes a `Stream` with a required `size`.
   - The new `open(key)` gives `{ stream, size, contentType }`, and `get` keeps returning bytes.
   - The blob route and `download` use `open`.
   - Multipart stays buffered, because Direct uploads cover large files.
6. **An Attachment is a JSON column,** `{ key, filename, size, contentType }`, typed and checked for Drift. There's no `attachments` table, and several files are a `hasMany` Model.
7. **Cleanup.**
   - Replacing an Attachment, or force-deleting its row, deletes the old object after commit, through `AfterCommit`.
   - A failed delete logs a warning and leaves the object orphaned.
   - A soft delete keeps the object, and there's no sweeper.
8. **Variants** are declared on the field and named by typed literals.
   - Each is made on its first request through the blob route and kept at `variants/<name>/<key>`.
   - Cloudflare uses the Images binding. Node, Bun and AWS use `sharp`, an optional peer dependency, with a clear error when it's missing.
   - In `space dev` on Cloudflare, if the local binding can't make a Variant, dev serves the original and logs one warning. This gets checked during the implementation.
9. **Visibility.** `visibility: "public"` gives stable, unsigned, long-cached URLs, and the default `"private"` gives Signed URLs. On AWS the public route caches its 302 for as long as the presigned URL is valid. A CDN is out of scope.
10. **Checks.** A field declares `types` and `maxBytes`. `Attachment.store` and `Attachment.fromUpload` check both and sniff image magic bytes.
11. **Keys** are written by the framework: `<model>/<field>/<random id>/<filename>`.

**Platforms.**

|               | Cloudflare                                               | Node and Bun                            | AWS                      |
| ------------- | -------------------------------------------------------- | --------------------------------------- | ------------------------ |
| Signed URL    | App route, streamed                                      | App route, streamed                     | App route, 302 to S3 GET |
| Direct upload | R2 presigned PUT (Alchemy `S3Credentials`), dev included | App-signed PUT route on the disk driver | S3 presigned PUT         |
| Streaming put | R2 takes a stream of known length                        | fs stream                               | S3 multipart upload      |
| Variants      | Images binding                                           | `sharp` (optional peer)                 | `sharp` in Lambda        |

**Files.**

- `services/bucket.ts` and `blob.ts` (`open`, stream `put`, `signedUrl`, `presignUpload`)
- each Platform's blob driver
- New:
  - the blob route, `http/blob-route.ts`
  - `db/model/attachment.ts`
  - the image drivers: the Images binding and `sharp`
- `infra/cloudflare.ts` (S3 credentials, CORS and the Images binding) and `infra/aws.ts`
- docs: the Storage part of `6-guides/6-services.md`

**Size and PR order.** 5 PRs:

- 6a, in wave 2:
  1. Signed URLs and the blob route
  2. `open` and streaming `put`
  3. `presignUpload` with `directUploads`
- 6b, in wave 3, after the ORM: 4. The Attachment column, with checks and cleanup 5. Variants

**Status.** 6a is done in wave 2: Signed URLs and the blob route, `open` and streaming `put`, and `presignUpload` with `directUploads`. The infra hasn't been tried in a real deploy yet. 6b is done in wave 3: the Attachment column and its Variants, through the Images binding on Cloudflare and sharp elsewhere.

---

## 7. Jobs: concurrency, uniqueness, chains, failed jobs everywhere

**Today.**

- `jobs/job.ts` (532 lines) has `tries`, `backoff`, `timeout` and `delay`. `dispatch` returns nothing.
- `consumeBatch` runs a batch's Jobs **one by one** (`Effect.forEach` without a concurrency option). The Node consumer claims 10 at a time (`node/queue.ts`), so each queue runs one Job at a time.
- `FailedJobs` (`jobs/failed.ts`) exists only on Node.
- On Cloudflare the `<queue>-failed` queues are dead-letter queues that nothing can read. They keep the default 4 days, while AWS's keep 14 (`infra/aws.ts:111`).
- Alchemy's queue consumer takes `maxConcurrency`. It has no resource for an `http_pull` consumer, and Cloudflare allows one consumer per queue.

**API.**

```ts
Queue.make("emails", { concurrency: 5 }); // Node in parallel, Cloudflare max_concurrency, AWS maximumConcurrency

Job.Class<SyncShop>("SyncShop")(
  { shopId: Schema.String },
  {
    queue: Sync,
    unique: { key: ({ shopId }) => shopId, for: "10 minutes", until: "done" }, // until: "done" | "started"
  },
);
const sent = yield * SyncShop.dispatch({ shopId }); // false: a duplicate, dropped

yield *
  Job.chain([new Fetch({ id }), new Resize({ id }), new Publish({ id })], {
    catch: new ChainFailed({ id }),
  });
```

```sh
space jobs:failed [--queue emails]
space jobs:retry <id> | --queue emails | --all
space jobs:forget <id> | --queue emails
```

**Settled** in the grill, and recorded in [ADR 0025](../adr/0025-jobs-uniqueness-chains-failed-jobs.md) and the Jobs terms in [GLOSSARY.md](../../GLOSSARY.md).

1. **Words:** Failed job, Chain and Unique job. Concurrency is a Queue option, not a term.
2. **Concurrency:** `Queue.make(name, { concurrency: n })` means at most n of the queue's Jobs at once.
   - On Node, `consumeBatch` runs up to n in parallel, and the consumer claims at least n.
   - On Cloudflare it becomes `max_concurrency`, and on AWS `maximumConcurrency`. On both, a batch stays sequential.
   - On AWS, `concurrency: 1` is a deploy error, because the minimum is 2. The hint points at Unique jobs.
   - With the option unset, each Platform keeps its own default.
3. **Uniqueness builds on gap 9's `Lock`,** not KV. It lands after 9a.
4. **A Unique job** declares `unique: { key, for, until? }`.
   - The lock is taken at dispatch. It's released when the Job is done, whether it succeeded or was given up (`"done"`, the default), or when it starts (`"started"`), and always once `for` passes.
   - `for` is required.
   - `dispatch` returns `true` when it sent the Job and `false` for a dropped duplicate.
   - No debouncing.
5. **Chains:** `Job.chain([...], { catch? })`.
   - The rest of the Chain rides in the envelope, and each Job dispatches the next one onto that Job's own queue when it succeeds.
   - A Job that is given up stops the Chain and dispatches `catch`.
   - No type check for queue bindings. A missing binding is a runtime error that leaves a Failed job, and the docs say so.
6. **Batches are deferred** to a follow-up after the lock and atomic counters.
7. **Failed jobs on Cloudflare:**
   - Each `-failed` queue gets an `http_pull` consumer, through a small resource of our own on the Cloudflare API, and a retention of 14 days.
   - `jobs:failed` pulls with a short lease and leaves the messages unacknowledged.
   - `jobs:retry` pulls, re-sends to the main queue and acknowledges.
   - The CLI uses the developer's `alchemy login` credentials.
8. **Failed jobs on AWS:**
   - `jobs:failed` uses `ReceiveMessage` with a short visibility timeout.
   - Retrying everything uses `StartMessageMoveTask`, and retrying one id receives, re-sends and deletes.
   - The CLI uses the developer's AWS credentials.
9. **`space jobs:forget <id> | --queue <name>`** drops Failed jobs on all three Platforms.
10. **Observe doesn't show Failed jobs in v1.**

**Files.**

- `jobs/job.ts` (`unique`, `chain`, `dispatch`'s return, and `consumeBatch` concurrency)
- `services/queue.ts` (`concurrency`), `node/queue.ts`, `jobs/failed.ts`
- New: `cloudflare/failed.ts`, `aws/failed.ts`, and the `http_pull` consumer resource
- `infra/commands/jobs.ts` (`forget`), `infra/cloudflare.ts` (`max_concurrency`, retention, the pull consumer), `infra/aws.ts` (`maximumConcurrency`)
- docs: `6-guides/7-jobs.md`

**Size and PR order.** 5 PRs, in wave 3:

1. Concurrency
2. Unique jobs, after 9a
3. Chains
4. Failed jobs on Cloudflare
5. Failed jobs on AWS, with `jobs:forget` on every Platform

Batches follow later.

**Status.** Done in wave 3: queue concurrency, Unique jobs on the Lock, Chains, and `jobs:failed`, `jobs:retry` and `jobs:forget` on every Platform. Batches stay deferred (ADR 0025). Not yet tried in a real deploy.

---

## 8. A REPL and the Scaffold

**Today.**

- There's no REPL.
- `space make:console` writes the App's own commands. `make:model`, `make:page`, `make:migration` and `make:module` each write one thing.
- `infra/db.ts` `Connect` returns `undefined` for D1 and DO SQLite, so the CLI can't reach them.
- `space jobs:*` already runs the App's entry in the CLI through `runInApp` and `load-entry.ts`.

**API.**

```sh
space repl [--app web] [--stage staging [--write]]
> yield* Post.find(1)
> yield* Post.where(Post.published, true).count()

space make:scaffold Post title:string body:text? published:boolean author:belongsTo:User [--api] [--force]
```

**Settled** in the grill, and recorded in [ADR 0026](../adr/0026-repl-runs-in-the-cli.md) and the Scaffold term in [GLOSSARY.md](../../GLOSSARY.md).

1. **The name is `space repl`.** `console` is taken by `Console.command`, and "tinker" means nothing outside Laravel.
2. **The REPL runs the App's entry in the CLI** through `runInApp`, picked with `--app`, so its services are the App's real layer.
3. **In dev on Cloudflare,** it opens the local D1 or DO SQLite file that `space dev` keeps, through the Node SQLite driver. KV, R2 and Queues use `space dev`'s local stubs. There's no eval route in the dev Worker.
4. **`--stage` works only with Postgres and libSQL.** Any other database is an error that names it. Remote D1 through the HTTP API is deferred.
5. **A `--stage` session is read-only unless `--write` is passed.** Stages named `prod` or `production` ask for confirmation once at start.
6. **Input:** a line with `yield*` is wrapped in `Effect.gen` and run, a bare Effect is run, and results are pretty-printed. Every module's exports (Models, Jobs, Events, Mailables, Policies) are in scope under their own names, plus `Effect`.
7. **The scaffold is `space make:scaffold`,** not `make:resource`, since a **Resource** is an infra thing.
8. **Layout:**
   - a module at `modules/posts/` with the Model, its migration, `api.ts` (Queries `list` and `show`, Commands `create`, `update` and `delete`), `api.server.ts` and `PostPolicy` in `policies.ts`;
   - Pages at `app/routes/posts/` for index, new, `[id]` and `[id]/edit`;
   - one test file.

   It's built on `make:module`, `make:model` and `make:policy`, not templates of its own.

9. **Fields are `name:type`** from a fixed list that maps to the Model's column helpers: `string`, `text`, `int`, `number`, `boolean`, `date`, `datetime`, `json`. A trailing `?` makes one nullable, and `author:belongsTo:User` is a relation. An unknown type is an error that lists the valid ones.
10. **Pages are Kit Effect UI only:** a table with a pager over `paginate`, and forms. `--api` writes Endpoints instead. Datastar is deferred.
11. **Access goes through the generated Policy.**
    - `list` and `show` use `"authenticated"`.
    - The Commands use `PostPolicy.can("update" | "delete")`.
    - `before` and each Action start as `true`, marked with a `// TODO`.
    - The test uses `testApp.actingAs` to check that each Command is allowed for a user and is a 403 for a guest.
12. **Existing files:** the scaffold refuses before writing anything and lists every clash. `--force` overwrites.

**Files.**

- New: `infra/commands/repl.ts`, `infra/make/scaffold.ts`
- `infra/db.ts` (the local SQLite file for D1 and DO SQLite), `infra/cli.ts`
- docs: the CLI reference

**Size and PR order.** 3 PRs, in wave 3:

1. `space repl`
2. The scaffold's server side: the module, the Policy and the test
3. The scaffold's Pages and `--api`

2 and 3 depend on gap 1 (`paginate`) and gap 5 (Policy).

**Status.** Done in wave 3: `space repl`, and `space make:scaffold` with Pages or `--api` Endpoints.

---

## 9. Small items

**Today.**

- `Cache` sits on Kv, which is only eventually consistent on Cloudflare. Its `remember` shares one run per isolate or process.
- RateLimiter is on every Platform: the `SpaceRateLimiter` Durable Object on Cloudflare, `node/rate-limiter.ts` on the state database, and the DynamoDB KV table on AWS (`aws/storage.ts`).
- `rateLimit(key, { limit, window })` already gives a 429 with `Retry-After`, and `clientNetwork` gives a per-network key.
- The HTML router answers an unmatched URL with a plain-text `"Not found"` (`http/ui.ts:177`). A Page whose params fail renders with `notFound` and a 404.
- `_middleware.ts` is the only underscore route file.
- ADR 0018 designed `Locale.path()`, but it isn't built. The i18n guide says it "isn't there yet".

**API.**

```ts
export const ShopSync = Lock.make("shop-sync", { key: Schema.String, ttl: "10 minutes" });
export const Report = Lock.make("report", { ttl: "1 minute" }); // one lock, no key

const lock = yield * ShopSync.acquire(shopId); // Option<{ token }>
yield * ShopSync.release(shopId, token);
yield * Report.with({ wait: "5 seconds" })(buildReport); // else LockTaken

export const SignIn = RateLimit.make("sign-in", {
  key: Schema.String,
  limit: 5,
  window: "15 minutes",
});
yield * SignIn.hit(`${email}:${yield * clientNetwork}`); // TooManyRequests past the limit

// app/routes/api/_middleware.ts
export const Api = RateLimit.make("api", { limit: 60, window: "1 minute" });
export default rateLimited(Api); // keyed by the user's id, else clientNetwork, plus the route

Locale.url(route, "fr"); // "/fr/about"
```

```sh
space down [--app web] [--secret s] [--retry 60]
space up [--app web]
```

**Settled** in the grill, and recorded in [ADR 0027](../adr/0027-lock-capability.md) and the Lock, Error page, Maintenance mode and Rate limit terms in [GLOSSARY.md](../../GLOSSARY.md).

1. **Lock is its own Capability,** not `Cache.withLock`.
2. **A Lock is declared with `Lock.make(name, { key?, ttl })` and used through that value:** `acquire`, `release` and `with`. `ttl` is required. Free string keys aren't accepted ([ADR 0029](../adr/0029-names-are-declared-once.md)).
   - `acquire` returns `Option<{ token }>`.
   - `release` only works for the holder's token, and is a no-op otherwise.
   - An expired lock is free for anyone.
3. **`Lock.with`** fails at once with `LockTaken`. With `wait`, it retries with backoff until then.
4. **On Cloudflare, it's a new `SpaceLock` Durable Object with one instance per key.** RateLimiter's class isn't touched.
5. **On Node, it's a `locks` row on the state database,** taken only when free or expired. **On AWS, it's a conditional put on the KV table** under `lock:`. There's no new infra.
6. **Error pages are `_404.ts` and `_500.ts`.**
   - `_404` renders for an unmatched HTML GET and for a Page's `notFound`.
   - `_500` renders for an unhandled failure in an HTML request, with no details outside dev. Dev keeps the overlay.
   - API and Endpoint requests keep their JSON errors.
   - Without the files, the App gets small Kit pages instead of plain text.
7. **Maintenance mode is a flag at `space:down` in each App's Kv.**
   - Cloudflare's KV propagation of up to 60 seconds is accepted and documented.
   - `space down` and `space up` reach Kv with the developer's own credentials, and the local Kv in dev.
8. **While the App is down:**
   - Requests get a 503 with `Retry-After` (from `--retry`), through `_503.ts` or the Kit page. API requests get JSON.
   - `--secret s` makes `?secret=s` set a bypass cookie signed with `APP_KEY`.
   - `/_space/*` stays up, and Queues and the Scheduler keep running.
9. **A rate limit is declared with `RateLimit.make(name, { key?, limit, window })`.**
   - It replaces `rateLimit(key: string, …)`, and the generated auth module and examples move to it.
   - `rateLimited(Api)` is its middleware.
   - The word "throttle" is dropped.
10. **The default key is the user's id when signed in, and `clientNetwork` otherwise,** plus the route's path, so limits are per route.
11. **`Locale.path()`:**
    - The default Locale has no prefix, and its prefixed URL 301s to the bare one (`/en/about` to `/about`).
    - `Locale.url(route, locale)` builds links, and the Kit's locale switcher uses it.
    - Pages get `hreflang` alternate links automatically.

**Files.**

- New: `services/lock.ts`, `cloudflare/lock.ts`, `node/lock.ts`, `aws/lock.ts`, `infra/commands/maintenance.ts`
- `infra/cloudflare.ts` (the `SpaceLock` class), `node/state.ts` (`locks`), `aws/storage.ts`
- `http/ui.ts` and `http/app.ts` (Error pages, the maintenance check), `codegen/plan.ts` (the `_404`, `_500` and `_503` files)
- `services/rate-limiter.ts` (`rateLimited`), the i18n code (`Locale.path`, `Locale.url`)
- docs: the guides for each

**Size and PR order.** 5 PRs. 9a, the Lock, comes first in wave 2, because gap 7's Unique jobs need it. The other four are independent and can land in any order:

1. 9a Lock
2. Error pages
3. Maintenance mode
4. `rateLimited`
5. The Locale URL prefix

**Status.** Done in wave 2: the Lock, Error pages, Maintenance mode, `RateLimit.make` with `rateLimited`, and `Locale.path`.

---

## 10. Realtime: Channels and Presence

**Today.**

- The Bus (`services/bus.ts`) is per topic.
  - Cloudflare: a `SpaceBus` Durable Object with hibernatable WebSockets.
  - Node: in-process, and written to the state database, which processes with subscribers read 4 times a second, so several instances already fan out.
  - AWS: `onceBus`, because Lambda buffers the response (`aws/lambda.ts:50`).
- **Live Queries** (`refreshOn`) re-run on Bus topics and stream over Effect RPC: NDJSON on a fetch stream (`ui/api.ts:118`). SSE exists only for Datastar pages.
- There are no client-addressable Channels and no Presence.

**API.**

```ts
export const OrderChannel = Channel.make("orders/:id", {
  messages: OrderUpdate, // a Schema, usually a tagged union
  access: OrderPolicy.can("view"), // the same Access type, checked once at subscribe
}); // transport: "rpc" by default

export const RoomPresence = Channel.presence("rooms/:id", {
  access: "authenticated",
  member: (user) => ({ id: user.id, name: user.name }),
});

export const Canvas = Channel.make("canvas/:id", {
  transport: "websocket",
  messages: CanvasUpdate,
  incoming: CursorMoved,
  receive: (msg, { user, params }) => Canvas.broadcast(params, new CursorAt({ ...msg, user: user.id })),
  access: "authenticated",
});

yield* OrderChannel.broadcast({ id }, new Shipped({ at }));

// A Page
Page.make(...).channel(OrderChannel, ({ params }) => ({ id: params.id }));
```

**Settled** in the grill, and recorded in [ADR 0028](../adr/0028-channels-and-transports.md) and the Realtime terms (Live Query, Channel, Presence) in [GLOSSARY.md](../../GLOSSARY.md).

1. **`transport: "rpc" | "sse" | "websocket"`, with `"rpc"` the default.**
   - `"rpc"` is the Effect RPC stream that live Queries already use.
   - `"sse"` is a GET of `text/event-stream` at `/_space/channels/<name>?<params>`. Each message's event name is its `_tag`.
   - `"websocket"` is opt-in. It's the only transport that takes client messages, through `incoming` and `receive`. It runs on the Channel's Durable Object on Cloudflare and as an upgrade on the same port on Node and Bun.
2. **Live Queries stay on Effect RPC.**
3. **The docs say when to pick each transport:**
   - `"rpc"` for Effect UI Pages.
   - `"sse"` for `EventSource`, Datastar and clients that aren't Effect.
   - `"websocket"` for frequent client messages (cursors, drawing, games), very low latency upward, or binary data.
   - SSE's limit of 6 connections per origin applies only on HTTP/1.1.
4. **AWS has no Channels in v1.** `space check` and deploy fail on an AWS App that uses one. API Gateway WebSockets is deferred.
5. **Several Node instances fan out through the state-database Bus,** with no Redis. `LISTEN/NOTIFY` may replace the polling later.
6. **`Channel.make(path, { messages, access, transport? })` and `Channel.presence(path, { messages?, access, member })`.**
   - There's no public/private split: `"anyone"` access makes a Channel public.
7. **Access is the same Access type,** Policies included, checked once at subscribe or connect. A revoked user keeps the stream until it closes.
8. **`broadcast` works from any server code through the Bus.** Messages aren't stored or replayed, and the client gets a typed `Reconnected`. `toOthers` is deferred.
9. **Messages go up through Commands,** except on WebSocket Channels. There's no whisper.
10. **Presence:**
    - The client gets `here`, `joining` and `leaving`.
    - On Cloudflare, the Durable Object keeps members and sees a close at once.
    - On Node, member rows on the state database are refreshed every 15 seconds and count as gone after 30.
    - One user in two tabs is one member.
11. **Pages subscribe with `.channel(Channel, params)`** on the Page builder. Messages reach the Page's update as typed messages, and Presence adds the member list to the model. Datastar pages use `"sse"` Channels.

**Files.**

- New: `realtime/channel.ts`, `realtime/presence.ts`, `realtime/sse.ts`, `realtime/websocket.ts`
- `cloudflare/bus.ts` (Presence, and WebSocket Channels on the Durable Object), `node/bus.ts` (member rows), `node/serve.ts` (the upgrade)
- `http/api.ts` (the RPC stream), `ui/page.ts` (`.channel`), `infra/check` (the AWS error)
- docs: a Realtime guide

**Size and PR order.** 5 PRs, in wave 4, after gap 5:

1. `Channel.make` and `broadcast` over RPC and SSE, with the AWS check
2. The Page builder's `.channel`
3. Presence
4. WebSocket Channels on Cloudflare and Node/Bun
5. The guide and an example

**Status.** Done in wave 4: `Channel.make` and `broadcast` over RPC and SSE, the Page builder's `.channel`, Presence, WebSocket Channels on Cloudflare and Node/Bun, the Realtime guide and a mini-saas example. Not yet tried in a real Cloudflare deploy.

---

## What can run in parallel

**Shared hot spots.** Two sessions editing these at once will conflict:

- `infra/cloudflare.ts` and `infra/aws.ts`: Mail (bindings and IAM), Storage (Images and the R2 token), Jobs (concurrency, pull consumer) and Realtime (the Durable Object)
- `db/model/*`: the ORM and Storage's Attachment column
- `index.ts` exports and the docs nav: small, easy merges

**Dependencies.**

```
1 ORM ──────────────┬──> 6b Attachment column ──> 8 Scaffold
5 Policies ─────────┼──────────────────────────> 8 Scaffold
                    └──> 10 Realtime
1 ORM (paginate) ──> 3 Notifications (list)
2 Mail (sending) ──> 2 Mail (Inbox)
9a Lock ──> 7 Unique jobs (batches deferred)
1 ORM (bulk update and delete) ──> 4 Statement.update and Statement.delete
9b–e: independent
```

**Proposed waves.** Each item in a wave runs as its own session in its own worktree. Merge locally to main as each lands.

| Wave  | In parallel                                                                        | Why together                                                                                                                                                                                                      | Status |
| ----- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| **1** | 1 ORM · 2 Mail (sending) · 3 Notifications · 4 Atomic writes · 5 Policies          | Disjoint files: `db/model`, `services/mail`, `notifications/` with Live Queries, `db/database.ts` with codegen, and `auth/policy`. Only Mail touches infra. Notifications' `list` waits for the ORM's `paginate`. | Merged |
| **2** | 6a Storage (signed URLs, streaming) · 9 Small items (the lock first)               | Storage owns infra in this wave.                                                                                                                                                                                  | Merged |
| **3** | 7 Jobs · 6b Attachment column with variants · 8 REPL and Scaffold · 2 Mail (Inbox) | The ORM, Policies and the lock are in. Jobs and the Inbox share infra in this wave: the Inbox lands after Jobs.                                                                                                   | Merged |
| **4** | 10 Realtime                                                                        | It needs Policies and a settled transport.                                                                                                                                                                        | Merged |

Four sessions at once is the most I'd run. Beyond that, the merges and reviews become the bottleneck, not the coding.
