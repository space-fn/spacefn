# API design audit

A design audit of spacefn's public API, done on 2026-12-08 at `3f1afe88`. It asks whether each API is needed, well named, typed, and the one way to do its job. It is not a bug hunt: for correctness, see [README.md](README.md).

Each finding gives:

- **Now:** the current API and its file.
- **Problem:** what is wrong with it.
- **Proposal:** a short sketch of a better API.
- **Effort:** S, M or L.
- **Breaks:** whether users' code must change.

Paths are under `packages/spacefn/src/` unless they say otherwise. Docs paths are under `packages/docs/content/`.

## Top changes, ranked by value

1. **Close the ADR 0029 holes.** Live Query `refreshOn` takes strings. `Page.search` takes strings. `App.make({ modules })` takes strings. `TokenInfo.abilities` is `string[]`. The docs teach template-string keys for `Cache.key` and `RateLimit.hit`. (Effect M. Breaks: yes, but only the string forms.)
2. **Give "send" one meaning.** `Mail.send` sends now, but `Notify.send` queues. Fold `Mail.job` and `Notify.job` into a `queue` option on the class, and add `Mail.queue` and `Notification.send`/`sendNow`. (Effect M. Breaks: yes.)
3. **One declaration shape.** Declare with `X.make(name, { key: Schema, ... })` and call methods on the result. Cache (`.key`), Feature (static `Feature.active(F, s)`) and SignedToken (secret passed on each call) differ today. (Effect M. Breaks: yes.)
4. **Split API tokens out of `Auth`, and give "can" one meaning.** `Auth.can` checks a token ability, while `Policy.can` checks an Action. Policy has three verbs for one question. (Effect M. Breaks: yes.)
5. **Resources are made with `X.make`.** Use `Mailer.make` and `Inbox.make` instead of `Mail.sender` and `Mail.inbox`, as the glossary and `Queue.make`, `Bucket.make` and `Database.make` do. (Effect S. Breaks: yes, with an alias period.)
6. **Platforms share one constructor and one option vocabulary.** Today it is `Cloudflare.with` vs `Node.make` and `Aws.make`, and `memory: "512m"` vs `memorySize: 2048`. (Effect S. Breaks: yes.)
7. **Stop leaking internals from `spacefn` and `spacefn/ui`.** Examples: `runEnvelope`, `JobDispatcher`, `JobEnvelope`, `mailerBinding`, `bucketBinding`, `pageView`, `RPC_PATH`, `apiClient`, the password constants, and both `databases` and `resources`. (Effect S. Breaks: rarely.)
8. **One name means one thing.** `Notifications` differs between `spacefn` and `spacefn/ui`. `Attachment` is a namespace, `MailAttachment` is a type, and users name their own Models `Attachment`. `for` means a scope, a Recipient and a duration. (Effect S–M. Breaks: yes.)
9. **Follow the glossary's word list.** Notification `via` and the `Lang` namespace with its `lang:` option use words the glossary says to avoid. Rename them `deliveries` and `Locale` or `Translation`. Merge `Lang.use` and `Lang.load`. (Effect S. Breaks: yes.)
10. **Type `Auth.user` and the SignedToken subject.** The Auth service holds `user: unknown`, and `SignedToken.issue(subject: string)` makes callers hand-build subjects. Register the User Model once and key tokens by a Schema. (Effect M. Breaks: some.)
11. **One way to write to the database inside `Db.atomic`.** `Statement.insert`, `update`, `delete` and `upsert` mirror `Model.create`, `query().update()` and the rest. Let Model writes be Statements as they are. (Effect M. Breaks: no, if Statement stays as an alias.)
12. **Use `Paginated` everywhere.** The mini-saas example hand-rolls `{ issues, total, pageSize }`. Make `Paginated` easy to return from a Query and use it in the example. (Effect S. Breaks: no.)
13. **One builder style per kind.** Today there are five shapes: Page's fluent builder, Endpoint's verb-options-handle chain, `make(name, opts)`, `Class(tag)(fields, opts, handler)`, and `for(Model, rules)`. Write down which shape fits which kind in an ADR, and move the outliers. (Effect L. Breaks: some.)
14. **Document an escape hatch to raw Alchemy.** The infrastructure doc says "you can see where it goes" but never shows how to add a raw Alchemy resource and bind it to an App. (Effect S. Breaks: no.)
15. **Kit exports pairs with two casings.** `Table` and `table`, `Shell` and `shell`, are a namespace and a view function with the same name. Pick one entry per block. (Effect S. Breaks: yes.)

## Capabilities, Resources and the App

### `App.make` takes module names as strings

- **Now:** `apps.ts`, `AppDefinition.modules?: readonly string[]`. For example, `App.make("admin", { modules: ["workspaces"] })` in `examples/mini-saas`.
- **Problem:** A typo or a renamed module folder fails only when the app runs, or not at all. This breaks ADR 0029.
- **Proposal:** Codegen already knows the module folders. Make them a `Register` union.
  ```ts
  interface Register { modules: "issues" | "workspaces" }
  App.make("admin", { modules: ["workspaces"] }); // checked
  ```
- **Effort:** S. **Breaks:** no, for valid code.

### `Mail.sender` and `Mail.inbox` are Resources hiding in a service namespace

- **Now:** `services/mail/index.ts`: `Mail.sender({ domain })` and `Mail.inbox(name, { domain, addresses })`.
- **Problem:** The glossary calls the sender a **Mailer**. Every other Resource is `X.make(name, ...)`: `Queue.make`, `Bucket.make`, `Database.make`, `ClickHouse.make`. `Mail` also mixes Resource constructors (`sender`, `inbox`), driver Layers (`cloudflare`, `ses`, `smtp`, `resend`, `memory`, `log`, `platform`) and operations (`send`, `job`, `attach`). It has 14 members.
- **Proposal:**
  ```ts
  export const Mailer = Mailer.make("mail", { domain: "mail.example.com" });
  export const Support = Inbox.make("support", { domain, addresses: ["help@example.com"] });
  Mail.send(new Welcome({ to }));     // operations stay on Mail
  Mail.drivers.ses(mailer);           // or MailDriver.ses
  ```
- **Effort:** S. **Breaks:** yes. Keep the old names as deprecated aliases for one minor version.

### `Observe.make` has no name

- **Now:** `observe/resource.ts`: `Observe.make({ token })`. `ClickHouse.make("telemetry")` does take a name.
- **Problem:** It is the only Resource without a name. The error `OBSERVE_FILE` ("not exported from a file of its own") exists because the name has to come from the file.
- **Proposal:** `Observe.make("observe", { token })`. The default could stay `"observe"`, but it should be written.
- **Effort:** S. **Breaks:** no, if the name is optional at first.

### `Env` holds up

- **Now:** `env.ts`. `Env.string`, `int`, `secret` and the rest wrap Effect `Config` and read from the Platform's `ConfigProvider`.
- **Verdict:** Good. It is a thin layer over Effect Config that adds the deploy-time declaration. No change.

## Models and the ORM

### `Model.Boolean` shadows the global

- **Now:** `db/model/index.ts` exports `Model.Boolean`.
- **Problem:** A reader sees `Boolean` and thinks of the JS global or `Schema.Boolean`. The other column helpers have no clash.
- **Proposal:** `Model.Bool`, or drop it and use `Schema.Boolean` with the column type inferred.
- **Effort:** S. **Breaks:** yes.

### `Attachment` should live in `Model`, as `Translated` does

- **Now:** `db/model/attachment-ns.ts` exports a top-level `Attachment` (`field`, `store`, `fromUpload`), while `Model.Translated` lives in `Model`. The root also exports `MailAttachment`.
- **Problem:** Two column kinds sit in two different places. `Attachment` clashes with a user's own `Attachment` Model; mini-saas has one. "Attachment" also means a mail file.
- **Proposal:**
  ```ts
  class Issue extends Model.Class<Issue>("Issue")({
    cover: Model.Attachment({ bucket: Uploads, variants: { thumb: { width: 200 } } }),
    title: Model.Translated(Schema.String),
  }) {}
  ```
  Keep `Mail.attach` for mail files and drop the `MailAttachment` name from the root.
- **Effort:** S. **Breaks:** yes.

### `Statement.*` repeats Model writes

- **Now:** `db/statement.ts`: `Statement.insert(Model, input)`, `update(query, changes)`, `delete(query)` and `upsert(Model, input, { on })`, all used inside `Db.atomic([...])`.
- **Problem:** Each is a second spelling of `Model.create`, `query().update`, `query().delete` and `Model.upsert`. A user has to learn which form goes where.
- **Proposal:** Model writes return a Statement-like value that `Db.atomic` accepts and `yield*` runs.
  ```ts
  yield* Db.atomic([
    Order.create({ ... }),
    Product.query().where(Product.id.eq(id)).update({ stock }),
  ]);
  ```
- **Effort:** M. **Breaks:** no, if `Statement` stays as an alias.

### Paginated shape is not used by the example

- **Now:** `examples/mini-saas` `SearchIssues` returns `{ issues, total, pageSize }`. The framework's `Paginated` is `{ rows, total, page, perPage, pages }`.
- **Problem:** Two shapes for one idea, and `pageSize` vs `perPage`.
- **Proposal:** Export `Paginated.schema(Issue)` for a Query's `success`, and use it in the example.
- **Effort:** S. **Breaks:** no.

### Effect Schema Model re-exports

- **Now:** `db/model/index.ts` re-exports `Field`, `FieldOption`, `GeneratedByDb`, `JsonFromString` and `Sensitive` from Effect.
- **Verdict:** Good reuse of Effect. Document that they are Effect's, so users can read Effect's docs for them.

## Pages, Queries, Commands and Endpoints

### Live Query `refreshOn` takes strings

- **Now:** `ui/define.ts`: `type RefreshOn = { readonly tag: string } | string`. The docs (`6-guides/3-pages.md:187`) and mini-saas use `refreshOn: ["TodoCompleted"]`.
- **Problem:** This breaks ADR 0029. A renamed Event leaves a Query that never refreshes, silently.
- **Proposal:** Accept only the Event class.
  ```ts
  Query.make("OpenTodos", { ..., refreshOn: [TodoCompleted] });
  ```
- **Effort:** S. **Breaks:** yes, for the string form. Update the docs.

### `Page.search` takes free strings

- **Now:** `ui/page.ts`: `.search(...names: readonly string[])`, read by codegen. Docs: `Page.search("q", "sort")`.
- **Problem:** The names are untyped, and the page gets them back as strings. Every other input (`Page.params`, `Endpoint` `query`) takes a Schema.
- **Proposal:**
  ```ts
  Page.search({ q: Schema.String, sort: Schema.Literal("new", "old") })
  ```
- **Effort:** M (codegen reads it). **Breaks:** yes.

### Endpoint vs Query/Command option names

- **Now:** `http/route.ts`: Endpoint options are `params`, `query`, `body`, `limits` and `access`. Query and Command use `payload`, `success`, `errors` and `access`.
- **Problem:** Mostly fine, since HTTP has these parts. But Endpoint has no `success` or `errors`, so its response is untyped where a Query's is typed.
- **Proposal:** Add optional `success` and `errors` to Endpoint, so `route:list --json` and OpenAPI can use them.
- **Effort:** M. **Breaks:** no.

### `spacefn/ui` leaks internals

- **Now:** `ui.ts` exports `pageView`, `apiClient` and `RPC_PATH`.
- **Problem:** Codegen and the client runtime use these, not users. Exporting them freezes them.
- **Proposal:** Move them to `spacefn/internal/ui`.
- **Effort:** S. **Breaks:** rarely.

## Jobs, Events, Mail, the Inbox and Notifications

### "send" means two things, and three queue wrappers overlap

- **Now:**
  - `Mail.send(m)` sends immediately.
  - `Mail.job({ queue, mailables })` makes a `SendMail` Job.
  - `Notify.job({ queue, notifications })`, then `Notify.send` queues and `Notify.sendNow` doesn't.
  - Files: `services/mail/index.ts`, `notifications/notify.ts`.
- **Problem:** The same verb does opposite things. Users must declare a wrapper Job per queue and list every class in it. The runtime errors "Notification is in two Notify.jobs" and "in no Notify.job" exist only because of this design.
- **Proposal:** Put the queue on the class, and use one verb pair everywhere.
  ```ts
  class Welcome extends Mailable.Class<Welcome>("Welcome")(fields, { queue: Emails }) {}
  class TodoDue extends Notification.Class<TodoDue>("TodoDue")(fields, { queue: Emails, ... }) {}

  yield* Mail.send(new Welcome(...));       // now
  yield* Mail.queue(new Welcome(...));      // later
  yield* Notification.send(user, new TodoDue(...));    // queued per Delivery
  yield* Notification.sendNow(user, new TodoDue(...));
  ```
  The framework makes the Job per queue itself.
- **Effort:** M. **Breaks:** yes.

### `Notify`, `Notifications` and `Notification` are three namespaces for one feature

- **Now:** `notifications/*`: `Notification` (the class), `Notify = { job, send, sendNow, memory }`, `Notifications = { topic, unread, list, markRead, markAllRead, prune }`, and `NotifyOutbox`. `spacefn/ui` exports a different `Notifications = { topic }`.
- **Problem:** Users must guess which of three names holds a verb. The same name, `Notifications`, has two shapes depending on the entry point.
- **Proposal:** One `Notification` namespace.
  ```ts
  Notification.send / sendNow / unread / list / markRead / markAllRead / prune / topic
  ```
  `spacefn/ui` exports `Notification.topic` too.
- **Effort:** S. **Breaks:** yes.

### Notification option `via`

- **Now:** Notification options `for`, `via`, `mail`, `database` and `webhook`.
- **Problem:** The glossary says Delivery, and to avoid "via". The `mail` Delivery returns an untyped `object`.
- **Proposal:** `deliveries: (n) => ["mail", "database"]`, typed from the keys declared. `mail` returns a Mailable.
- **Effort:** S. **Breaks:** yes.

### Mailable `to` is a magic field

- **Now:** In `Mailable.Class` fields, `{ to: Schema.String, ... }`. The framework reads `to` by name.
- **Problem:** The recipient is a delivery concern, and it hides among the template's data. A typo gives a Mailable with no recipient.
- **Proposal:** `Mail.send(new Welcome({ name }), { to })`, or a typed `Mailable.Class(tag)({ to: Mailable.To, ... })`.
- **Effort:** M. **Breaks:** yes.

### Job internals are exported

- **Now:** `index.ts` exports `JobDispatcher`, `runEnvelope`, `JobEnvelope` and `RunOutcome`.
- **Problem:** These are the Platform runtimes' API, not the app's.
- **Proposal:** Move them to `spacefn/internal/jobs`.
- **Effort:** S. **Breaks:** rarely.

### `Listen.to` is a one-member namespace

- **Now:** `Listen = { to }`, used as `Listen.to(Event, [listeners])`.
- **Problem:** It is a namespace made for one sentence.
- **Proposal:** `Event.listen(TodoCompleted, [...])`, or `TodoCompleted.listen([...])` on the class.
- **Effort:** S. **Breaks:** yes.

### `unique.for` is a duration

- **Now:** `jobs/job.ts`: `unique: { key, for: Duration, until }`.
- **Problem:** `for` is a scope on Feature and a Recipient on Notification. Durations elsewhere are `ttl`, `window` and `expiresIn`.
- **Proposal:** `unique: { key: Schema | (p) => Key, ttl: "1 hour", until }`.
- **Effort:** S. **Breaks:** yes.

## Policies, Roles, Auth and API tokens

### "can" has two meanings, and Policy has three verbs

- **Now:**
  - `auth/auth.ts`: `Auth.can("todos:read")` checks an API token's abilities.
  - `auth/policy.ts`: `Policy.for(Model, rules)` gives `.can(action, load)` (a Check), `.authorize(action, user, model)` (fails) and `.allows(action, user, model)` (a boolean).
  - `Role.has(user, role)` takes the user first.
- **Problem:** Two kinds of permission share the word "can". Three verbs on Policy answer one question in three shapes, and the argument order differs from Role's.
- **Proposal:**
  ```ts
  access: ApiToken.can("todos:read")         // token ability
  access: TodoPolicy.can("update", loadTodo) // Action, a Check
  yield* TodoPolicy.authorize("update", todo) // the user comes from Auth
  const ok = yield* TodoPolicy.allows("update", todo)
  Role.has("admin")                          // a Check, current user
  ```
  Drop the explicit `user` argument where Auth already knows it.
- **Effort:** M. **Breaks:** yes.

### API tokens are folded into `Auth`

- **Now:** `Auth.token`, `tokens`, `revokeToken` and `revokeTokens`. `SessionOptions.tokens: true | { table }`. `TokenInfo.abilities: string[]`.
- **Problem:** The glossary has **API token** as its own concept. `Auth` already has 11 statics. `abilities` is `string[]`, so an unknown ability passes the types.
- **Proposal:**
  ```ts
  ApiToken.issue({ user, abilities: ["todos:read"], name: "CI", expiresIn })
  ApiToken.list(user) / revoke(id) / revokeAll(user) / can(ability)
  interface TokenInfo { abilities: ReadonlyArray<Ability> }
  ```
- **Effort:** M. **Breaks:** yes.

### `Auth`'s user is `unknown`

- **Now:** `auth/auth.ts`: the service's shape holds `user: unknown`. `Auth.user` returns it cast.
- **Problem:** Each app re-asserts its User type.
- **Proposal:** Register the User Model once: `interface Register { user: User }`, as abilities already are.
- **Effort:** M. **Breaks:** no.

## Storage, Attachments and Variants

### `bucketBinding` is exported

- **Now:** `index.ts` exports `bucketBinding`, and `mailerBinding` too.
- **Problem:** These are the Cloudflare binding names, a Platform detail.
- **Proposal:** Make them internal.
- **Effort:** S. **Breaks:** rarely.

### Attachment and Variant

- See "Attachment should live in `Model`" above. Variants are options on the field, which reads well. Keep that.

## Lock, RateLimit, Cache, Feature and SignedToken

### Declarations take four shapes

- **Now:**
  - `services/lock.ts`: `Lock.make(name, { key?: Schema, ttl })` gives `.acquire`, `.release` and `.with(key)`.
  - `services/rate-limiter.ts`: `RateLimit.make(name, { key?, limit, window })` gives `.hit(key)`.
  - `services/cache.ts`: `Cache.key(name, schema, { ttl })` gives `remember`, `get`, `put` and `forget`.
  - `services/feature.ts`: `Feature.make(name, { for, resolve })`, then statics `Feature.active(F, scope)` and the rest.
  - `auth/signed-token.ts`: `SignedToken.make(purpose, { ttl })`, then `issue(subject: string, secret)` and `verify(token, secret)`.
- **Problem:** Lock and RateLimit are the model: a named declaration whose key is a Schema, with methods on the value. Cache uses `.key` and puts a template string in the name. Feature uses statics. SignedToken takes the secret on each call and an untyped subject.
- **Proposal:** One shape.
  ```ts
  const OpenTodos = Cache.make("open-todos", { key: UserId, value: Schema.Number, ttl: "10 minutes" });
  yield* OpenTodos.remember(userId, count);

  const Board = Feature.make("board", { for: Workspace, resolve });
  yield* Board.active(workspace);

  const VerifyEmail = SignedToken.make("verify-email", { subject: UserId, ttl: "1 day", secret: Crypt.Key });
  const token = yield* VerifyEmail.issue(user.id);
  ```
- **Effort:** M. **Breaks:** yes.

### Docs teach template-string keys

- **Now:**
  - `6-guides/6-services.md:175`: ``Cache.key(`open-todos:${userId}`, ...)``.
  - The `rate-limiter.ts` doc comment: ``SignIn.hit(`${email}:${network}`)``.
- **Problem:** ADR 0029 says a key made from data goes through the declaration's typed key.
- **Proposal:** `RateLimit.make("sign-in", { key: Schema.Struct({ email, network }), ... })`, then `SignIn.hit({ email, network })`.
- **Effort:** S. **Breaks:** no (docs only, until Cache changes).

### `RateLimit` and `RateLimiter` are two names

- **Now:** Both are exported, plus `rateLimited`, `clientAddress` and `clientNetwork`. `Lock` uses one name for the declaration and the service.
- **Proposal:** Keep `RateLimit` public and make `RateLimiter` internal. Let `rateLimited` accept keyed limits with a key function.
- **Effort:** S. **Breaks:** rarely.

### Cache vs Effect's Cache

- **Now:** `Cache.key` is a Kv-backed, cross-request cache.
- **Verdict:** Effect's `Cache` is in-memory and per-process, so this does not duplicate it. Say so in the docs, since the name collides.

## Locale and translation

### `Lang` clashes with the glossary

- **Now:** `lang/lang.ts`: `Lang = { locale, pick, use, load, override, remember, switch }`. The App option is `lang: { default, from }`. The CLI has `lang:add` and `lang:set`.
- **Problem:** The glossary says **Locale**, and to avoid "lang". `Lang.use` (server) and `Lang.load` (Page) are two names for loading a Namespace. `Locale` already exists for the detectors.
- **Proposal:**
  ```ts
  App.make("web", { locale: { default: "en", from: [Locale.query(), Locale.cookie()] } })
  Translation.load(Namespace)      // one name, both sides
  Locale.current / Locale.switch / Locale.remember
  ```
  The CLI becomes `locale:add`. The file stays a Lang file, which the glossary allows.
- **Effort:** S. **Breaks:** yes.

## Channels and Presence

- **Now:** `realtime/channel-ns.ts`: `Channel.make(path, { messages, access, transport? })` and `Channel.presence(path, { access, member })`. A WebSocket channel adds `incoming` and `receive`. Also exports `Here`, `Joining`, `Leaving` and `Reconnected`.
- **Problem:** The path string is both name and route. It is typed from its `:params`, which is fine. The presence event classes are top-level exports with generic names.
- **Proposal:** `Channel.Here`, `Channel.Joining`, and so on. Keep the rest.
- **Effort:** S. **Breaks:** yes.

## Observe

- **Now:** `observe/resource.ts`. `Observe.make({ token, store?, access? })` and `ClickHouse.make(name, opts?)`.
- **Problem:** No name; see "Observe.make has no name" above. `ObserveAccess` is `(user) => boolean | Effect`, while every other `access` in the framework takes an `Access` or a Check.
- **Proposal:** `access: Role.has("admin")`, reusing `Access`.
- **Effort:** S. **Breaks:** yes.

## Kit and Theme

### Two casings per block

- **Now:** `kit/ui.ts` exports `Table` and `table`, `Shell` and `shell`, plus `TablePage`, `ApplyScheme` and `paletteMatches`.
- **Problem:** A namespace and a function that differ only in case are easy to mix up in imports.
- **Proposal:** `Table.view(h, opts)` and `Table.page(row)`, `Shell.view(h, opts)`. One export per block.
- **Effort:** S. **Breaks:** yes.

### `ApplyScheme` is a Command the Kit declares

- **Now:** `kit/blocks/shell.ts:57`.
- **Problem:** A Command named by the framework shares the app's Command namespace.
- **Proposal:** Prefix the framework's names (`space:ApplyScheme`) or reserve them in codegen.
- **Effort:** S. **Breaks:** no.

## The `space` CLI and `make:` generators

- **Now:** `infra/cli.ts`. The verbs include `new`, `dev`, `build`, `deploy`, `destroy`, `gen`, `migrate`, `migrate:status`, `migrate:fresh`, `db:seed`, `check`, `route:list`, `feature:activate`, `feature:deactivate`, `down`, `up`, `jobs:failed`, `jobs:retry`, `jobs:forget`, `repl`, `lang:add`, `lang:set`, `key:generate`, `upgrade`, `upgrade:code`, `docs` and `clean`. Generators in `infra/make/` cover auth, console, event, job, mail, migration, model, module, notification, page, policy, scaffold and theme.
- **Problem:** The CLI is close to Laravel's and reads well. A few gaps:
  - There is no `make:query`, `make:command`, `make:endpoint` or `make:channel`, though these are the most common things to write.
  - `make:mail` vs the class name Mailable.
  - `lang:*` vs Locale (see above).
- **Proposal:** Add the four generators and rename `make:mail` to `make:mailable` with an alias.
- **Effort:** M. **Breaks:** no.

## `infra/` and the Platforms

### Platform constructors differ

- **Now:** `infra/cloudflare.ts`: `Cloudflare.with({ domain, workersDev, compatibilityDate, waf })`. `infra/node.ts`: `Node.make({ port, host, memory?: string, writable })`. `infra/aws.ts`: `Aws.make({ memorySize?: number, logRetention })`.
- **Problem:** `with` vs `make`. Memory is a Docker string on one Platform and a megabyte number on another.
- **Proposal:** `Cloudflare.make(...)`, and `memory: "512 MB"` parsed on both (Effect has no size type, so a small `Size` parser).
- **Effort:** S. **Breaks:** yes.

### No documented escape hatch to raw Alchemy

- **Now:** `5-deployment/4-infrastructure.md:9` says `Stack.make` is an Alchemy stack, "so you can see where it goes". No example imports `alchemy` to add a resource of its own. `DeployApp` has internal fields `own`, `keep` and `shared`.
- **Problem:** Users can't tell how to add, say, a Durable Object or an SQS topic and bind it to an App. They won't know whether spacefn's Resources compete with Alchemy's.
- **Proposal:** A documented hook, and one example.
  ```ts
  Stack.make("app", { platform, apps, extra: (stack) => ({ topic: new AWS.SNS.Topic("alerts") }) })
  ```
  Keep `DeployApp` internals out of the public type.
- **Effort:** M. **Breaks:** no.

### `infra/` mostly does not redo Alchemy

- **Verdict:** Each Platform turns Resources into Alchemy resources. It doesn't wrap Alchemy's own APIs one by one. The WAF option takes raw rule expressions, which leaks Cloudflare's syntax but is honest about it. No change needed beyond the escape hatch.

## Docs vs code

What I checked, and where the docs and code disagree:

- **Agree:** `Statement.upsert/update/delete` (`6-guides/5-database.md:454`) exist in `db/statement.ts`. `Notifications.list` (`6-guides/7-jobs.md:529`) exists. `Node.make`, `Aws.make`, `Cloudflare.with`, `Observe.make`, `Feature.active`, `Auth.can` and `Auth.token` match their code shapes.
- **Teach what ADR 0029 forbids:**
  - `6-guides/3-pages.md:187`: `refreshOn: ["TodoCompleted"]`.
  - `6-guides/3-pages.md:81`: `Page.search("q", "sort")`.
  - `6-guides/6-services.md:175`: a template-string `Cache.key`.
- **Glossary drift in the docs:** `6-guides/7-jobs.md:518` explains Deliveries through "`via`". `6-guides/13-i18n.md` uses `lang:` and `Lang.*`.
- **Gap:** `5-deployment/4-infrastructure.md` doesn't show how to add a raw Alchemy resource.
- **Not checked:** I didn't check every doc page line by line. A scripted check of `Name.member` references found no missing members, but its match was loose.

## Laravel Rust: ideas worth borrowing

The new framework is **Laravel Rust**, the Laravel team's official first beta, announced 2026-12-01. It is built on Axum, Tokio and SQLx, and its docs are at `laravel.com/rust/docs`. Community projects in the same space include Ferro, Oxidite, Ruskit and Suprnova, but Laravel Rust is the one meant here.

Ideas that read well even in Rust, and what each would mean for spacefn:

1. **Links name the handler, not a string.** `route!(users::show, &user)` and `redirect!(posts::show, &post)`. A rename breaks the build. spacefn could do the same: `Link.to(ShowTodo, { id })` takes the Page value, never a path string.
2. **The handler's inputs say what it needs.** `Valid<StoreMonitor>`, `Params<T>`, a bound Model. spacefn's Schemas already do this. Route-model binding (`show(post: Post)`, which returns 404 when the row is missing) maps to `Page.params({ id: FindUser })`. Extend it to Endpoints: `params: { todo: Todo.bind }`.
3. **An input type must declare its authorization.** It is `anyone`, `authenticated` or a custom rule. spacefn already requires `access` on Query and Command, which matches. Check that Endpoint and Channel require it too.
4. **Typed column conditions.** `Monitor::status.eq(Down) & Monitor::interval.lte(60)`. spacefn already has `Product.stock.eq(0)` with `and` and `or`. That matches, so keep it.
5. **No lazy loading; `.with` is explicit.** spacefn already matches.
6. **Dispatch is a method on the job value.** `RunCheck { monitor }.dispatch()`, where a Model is sent by key and reloaded. spacefn's `Job.Class` could offer `new RunCheck({ monitor }).dispatch()` beside `Job.dispatch`, and the same for Mailables (`.send()`, `.queue()`). This supports top change 2.
7. **Secrets don't serialize by type.** `PasswordHash` and `RememberToken` refuse `Serialize`. spacefn has `Sensitive` from Effect, so use it on the auth tables by default.
8. **Fakes and a clock in tests.** `queue::fake()` and `app.travel(...)` inside `#[laravel::test]`. spacefn has `Notify.memory` and `Mail.memory`. Collect them as `Test.fake(Queue)`, `Test.travel("1 day")`, one place to look.
9. **`route:list --json` and resource routes.** `resource!(photos)` maps seven handler names. spacefn's `make:scaffold` generates the files, but a `Resource.routes(Photos)` declaration would make the route table shorter.

## Proposed merges and removals

Merges:

- `Mail.job` and `Notify.job` → a `queue` option on `Mailable.Class` and `Notification.Class`.
- `Notify` + `Notifications` + UI `Notifications` → `Notification`.
- `Auth.token`, `tokens`, `revokeToken` and `revokeTokens` → `ApiToken`.
- `Lang.use` + `Lang.load` → `Translation.load`.
- `Statement.*` → Model writes accepted by `Db.atomic`. Keep `Statement` as an alias.
- `RateLimiter` → internal. `RateLimit` is the only public name.
- `Listen.to` → `Event.listen`.
- `Table`/`table` and `Shell`/`shell` → one export each.
- `Attachment` (top level) → `Model.Attachment`.

Renames:

- `Mail.sender` → `Mailer.make`.
- `Mail.inbox` → `Inbox.make`.
- `Cache.key` → `Cache.make`.
- `Cloudflare.with` → `Cloudflare.make`.
- `memorySize` → `memory`.
- Notification `via` → `deliveries`.
- App `lang:` → `locale:`.
- `unique.for` → `unique.ttl`.
- `Model.Boolean` → `Model.Bool`.
- `make:mail` → `make:mailable`.

Removals from public entry points (move to `spacefn/internal/*`):

- From `spacefn`: `runEnvelope`, `JobDispatcher`, `JobEnvelope`, `RunOutcome`, `mailerBinding`, `bucketBinding`, the password constants (`MAX_ITERATIONS` and the rest), and one of `databases` or `resources`.
- From `spacefn/ui`: `pageView`, `apiClient` and `RPC_PATH`.
- `MailAttachment` from the root, since `Mail.attach` covers it.

Type tightenings (ADR 0029):

- `RefreshOn` → Event classes only.
- `Page.search` → a Schema record.
- `AppDefinition.modules` → a `Register` union.
- `TokenInfo.abilities` → `Ability[]`.
- `Auth` user → `Register["user"]`.
- SignedToken subject → a Schema.
- Cache and RateLimit keys → a Schema, with no template strings in the docs.
