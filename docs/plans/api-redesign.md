# API redesign

## Context

Make spacefn's public API consistent before it settles: names declared once, one verb per meaning, three declaration shapes, readable durations, and no internals in the public entry points. The decisions come from the grill on `docs/audit/api-design.md` and live in:

- ADR 0029 (names are declared once, one declaration shape), ADR 0030 (`send` is now, `queue` is later), ADR 0031 (durations are readable), ADR 0032 (three declaration shapes), and the update to ADR 0022 (Model writes are statements).
- `GLOSSARY.md`: **Notification**, **Mailable**, **Recipient**, **API token**, **Feature** (`per`), **Locale**, **Translation**. **Scope** stays the query Scope.

Constraints the code can't show:

- Aliases for one minor version only where a step says so (`Mail.sender`/`Mail.inbox`, `Mail.*` drivers, `make:mail`). Every other rename breaks. Each step lists its renames in its commit subjects so the final step can gather them.
- Every step updates the docs pages, examples and `make:` templates that use what it changes, so no step leaves the docs teaching an old name.
- `src/index.ts`, `src/ui.ts` and `package.json` `exports` are shared by most steps. Conflicts there are mechanical: keep both sides.
- Each step ends with `pnpm check` and `pnpm test` passing on its branch.

## Wave 1 (parallel)

1. **ORM** (decisions 17, 18, 19): `Model.Attachment` (moved from the root `Attachment`) and `Model.Bool` (replaces `Model.Boolean`); `MailAttachment` leaves the root export; Model writes (`insert`, `update`, `delete`, `upsert`) return a value that `yield*` runs alone and `db.atomic([...])` collects, with `Statement.*` kept as an alias; `Paginated.schema(Row)`, used by mini-saas. Files: `src/db/**`, `src/infra/make/model.ts`, `examples/mini-saas`, `packages/docs/content/6-guides/5-database.md`. Done when a Model write runs inside `atomic` in a test on SQLite and D1 batch, and mini-saas returns a `Paginated.schema` result. Status: done (3a822f97)
2. **Mail and Notifications** (decisions 5, 6, 7, 8, 9, 10, the `make:mailable` part of 27): `Mail.send`/`Mail.queue` and `Notification.send`/`Notification.queue` per ADR 0030, with the queue as a class option and codegen building one Job per queue; recipients as a send option (`{ to }`); one `Notification` namespace, also in `spacefn/ui`; `via` → `deliveries`, `for` → `recipient`; `app.notifications.sent` in testing, `Notify.memory` and `NotifyOutbox` no longer public; `Mailer.make`, `Inbox.make`, `MailDriver.*` with aliases; `make:mail` → `make:mailable` with an alias, both generators scaffold `queue(...)`. Files: `src/services/mail/**`, `src/notifications/**`, `src/http/inbox-route.ts`, `src/testing/**`, the queue part of `src/codegen/**`, `src/infra/make/{mail,notification}.ts`, `src/infra/aws-inbox.ts`, docs `6-guides/{6-services,7-jobs,9-testing}.md`. Done when a test queues a Mailable and a Notification through the built Job, `queue` on a class without `{ queue }` is a type error (a `@ts-expect-error` test), and `Notify` no longer exists outside the aliases. Status: done (884233d3)
3. **Endpoint errors** (decision 20): `success` and `errors` optional on Endpoints; the status comes from the error class's `httpApiStatus` annotation (check Effect supports it first; if not, stop and say so); an undeclared failure is a 500. Files: `src/http/{route,respond,api}.ts`, `src/errors.ts`, `src/infra/commands/route-list.ts`, docs `6-guides/2-routes.md`, `7-reference/4-errors.md`. Done when tests cover a declared `Conflict` (409), a declared custom error with a status, and an undeclared failure (500). Status: done (38d9f2a7)

## Wave 2 (parallel)

4. **Auth** (decisions 11, 12, 13, 14's `Policy.make`, 2's SignedToken, 3's `TokenInfo.abilities`): an `ApiToken` namespace for issuing and checking tokens; `authorize("update", todo)` and `allows(..., { user })` take the user from Auth; `Role.has("admin")` is a Check; `Register["user"]` types Auth's user; `Policy.for` → `Policy.make(Model, rules)`; `SignedToken.make(purpose, { subject, ttl })` reads `APP_KEY`, so `issue` and `verify` take no secret; `TokenInfo.abilities` is `Ability[]`. Files: `src/auth/**`, `src/infra/make/{auth,auth-templates,policy,scaffold}.ts`, examples that declare Policies, docs `6-guides/8-auth.md`. Done when the examples type-check with the new names and tests cover an `ApiToken` round trip, `Role.has` as a Check and a SignedToken without a passed secret. Status: done (616898e1)
5. **Declarations** (decision 2): `Cache.key(name, schema, opts)` → `Cache.make(name, { key, value, ttl })` with `remember` and the rest as methods; `Feature.make(name, { per, ... })` with `active` and its siblings as methods; `RateLimiter` stops being a public name; the docs' template-string keys go through declared keys. Files: `src/services/{cache,feature,rate-limiter}.ts`, `src/infra/commands/feature.ts`, docs `6-guides/6-services.md`. Done when no public Cache, Feature or RateLimit API takes a string key at the call site. Status: done (5ba099eb)
6. **Platforms and raw Alchemy** (decisions 25, 26): `Cloudflare.make` like the other Platforms, `memory: "512 MB"` on every Platform; a `bind` option that hands a raw Alchemy resource to an App, with a guide section and an example. Files: `src/infra/{cloudflare,aws,node,alchemy,stack}.ts`, `src/apps.ts`, `src/platform.ts`, one example, docs `5-deployment/**`. Done when an example deploys config with `bind` in a dry run (`space build`) and every Platform accepts `memory`. Status: done (b278565f)

## Wave 3 (parallel)

7. **Typed names through codegen** (decisions 1, 3): `refreshOn` takes Event classes or tags checked against `Register["events"]`; `Page.search` takes a Schema record; `App.make({ modules })` checks a `Register["modules"]` union; codegen writes both unions. Files: `src/ui/{define,page}.ts`, `src/codegen/**`, `src/app.ts`, docs `6-guides/{3-pages,15-realtime}.md`. Done when a misspelt event tag, search key or module name is a `@ts-expect-error` test. Status: done (a2fe9a1c)
8. **Events, Jobs, Channels, Observe** (decisions 14, 16, 21): `Listen.to(Event, ...)` → `Event.listen([...])`; `unique.for` → `unique.ttl`; `Channel.Here`, `Joining`, `Leaving`, `Reconnected`; `Observe.make("observe", { access: Role.has(...) })`. Files: `src/jobs/**`, `src/realtime/**`, `src/observe/resource.ts`, `src/infra/make/event.ts`, docs `6-guides/{7-jobs,10-observe,15-realtime}.md`. Done when the examples use the new names and the old ones are gone. Status: done (d61706c0)
9. **Kit** (decision 23): `Table.view`, `Table.page`, `Shell.view`; the Kit's Command names are reserved, so an App declaring one is an error. Files: `src/kit/**`, docs `6-guides/11-kit.md`. Done when the Kit's tests and the examples use one casing per block. Status: done (a0b487ae)
10. **Generators** (decision 27): `make:query`, `make:command`, `make:endpoint`, `make:channel`. Files: `src/infra/make/**` (new files plus `index.ts`), `src/infra/cli.ts`, docs `7-reference/2-cli.md`. Done when each generator writes files that type-check in a fresh starter. Status: done (1b4a853a)

## Wave 4

11. **Locale** (decision 24): `Locale` and `Translation` replace `Lang`; `space locale:` and `locale:add` replace `lang:`. Files: `src/lang/**`, `src/ui/lang.ts`, `src/kit/lang.ts`, `src/infra/{commands/lang,lang-files}.ts`, `src/codegen/{plan-lang,render-lang}.ts`, docs `6-guides/13-i18n.md`. Done when no public `Lang` name is left. Status: done (800faeff)

## Wave 5

12. **Durations and internals** (decisions 4, 22): every duration option takes `` `${number} ${Unit}` `` or a `Duration` per ADR 0031; `runEnvelope`, `JobDispatcher`, `JobEnvelope`, `RunOutcome`, `mailerBinding`, `bucketBinding`, the password constants, `RateLimiter`, one of `databases`/`resources`, and from `spacefn/ui` `pageView`, `apiClient`, `RPC_PATH` move to `spacefn/internal/*`. Files: every options type with a duration, `src/index.ts`, `src/ui.ts`, `package.json` `exports`, the generated entries that import internals. Done when a bare number or `"Infinity"` is a type error in a test and the root and `ui` exports list none of the internals. Status: done (93bfaebb)

## Wave 6

13. **Final check**: `pnpm check`, `pnpm test`, every example type-checks and builds, the docs build, and a grep finds none of the old names outside aliases and ADRs. Gather the renames from the step commits into the release notes. Status: done (5021c31d)

Landing: merge (2ae488c7 on main, not pushed). Left open: `pnpm --filter spacefn build` fails with TS2883 in `src/infra/cloudflare-pull.ts` and `src/infra/failed-aws.ts`, files this plan did not touch.
