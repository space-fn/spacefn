# Phase 6 settles testing this way

Phase 6 of the v0.12.0 spec replaced `testApp(manifest, services)`, `testDb`, `memoryServices`, `testEnv`, `form` and the `QueueInbox` and `MailOutbox` exports of `spacefn/testing` with `testApp(App)`. None of the old helpers stays as a shim. The spec left some choices open. This records how each went.

## Booting an App

- `testApp(Shops)` takes the App from `infra/app.ts`, not its manifest. It finds the App's `entry.ts` through `spacefn/internal/entries`, a virtual module the Vite plugin writes: each App's name mapped to an import of its entry. That keeps the lookup in codegen, the one hidden part [ADR 0001](0001-explicit-and-typed-not-magic.md) allows. Without the plugin, `testApp` fails with a hint. `testApp(entry)` takes an entry directly, for a test that builds its own, as spacefn's own tests do.
- Under Vitest, the plugin serves `spacefn/platform` as `memoryPlatform` from `spacefn/testing`. So the entry's `platform(manifest)` gives in-memory Capabilities (Kv, Blob, Queue, Bus, RateLimiter) and an in-memory SQLite connection per database. Each database is migrated when it opens, whatever `migrateOn` says. A Durable Object database is skipped, since there is no Durable Object to open it in.
- `testApp` returns an `Effect` scoped to the test. Each call builds the entry's services again, so each test gets fresh databases. `@effect/vitest`'s `it.effect` closes the scope.
- The env is hermetic: `options.env` is all the App reads, default `{}`. A test never reads the machine's `.env` or variables.
- `options.services` goes over the entry's services and is built with them. It replaces a service that a later one reads. It can't change one the entry has already used to build another. So mini-shopify's test sets `SPACE_DATA_DIR` through `env` rather than replacing the shops' host.

## Requests

- `fetch` and `post` give the `Response`. `rpc(Query or Command, payload)` calls through the real RPC endpoint and gives the decoded `Exit`. A Command's payload is checked first, as the browser does. A transport error or a defect is a `Die` in that `Exit`.
- Like a browser, a `testApp` keeps the cookies its responses set and sends them back, and an expired cookie is dropped. So a session from `SignIn` carries over to the next calls with no setup. `make:auth`'s `users.test.ts` tests the sign-in flow this way, with no cookie jar or `ManagedRuntime` of its own.
- Every non-GET request carries `Origin: http://app.test`, so the CSRF check passes as it does for a browser.

## actingAs

- `app.actingAs(user)` doesn't sign in through `Auth.login`; that would need a session row and a user from the database. Instead, `testApp` wraps the App's `Auth`. A request carrying `actingAs`'s header is that user's, and every other request goes to the App's own `Auth`. The header carries a key into a map in this `testApp`, not the user, and only `testApp`'s wrapped `Auth` reads it; a deployed App has no such wrapper.
- An App without `Auth` still gets `Auth.user` from `actingAs`. `login`, `logout` and the rest die, with a hint to add `Auth.session` to the entry.

## Fakes

- Fakes are Layers on top of the entry's services, never globals: `Mail.memory` records into `app.mail.sent(Mailable?)`, a `JobDispatcher` records into `app.jobs.dispatched(Job?)`, and the `EventListeners` are wrapped so `app.events.dispatched(Event?)` sees every Event.
- Jobs run inline by default. A dispatched Job runs once, in the dispatcher's fiber, and its outcome is recorded. A failure isn't retried, so a test sees its outcome, `"dropped"` or `{ retryIn }`, rather than a loop. `{ jobs: "record" }` only records.
- Events and Jobs are matched by tag, not by class. An Event's or Job's value is an instance of the base class that `Event.Class` and `Job.make` build, not of the app's subclass.

## Factories

- The spec writes `yield* UserFactory.create()` in the test. A factory needs the App's database, which the test's own context doesn't have, so it runs through `app.run(UserFactory.create())`. `app.run` runs any Effect with the App's services, a module's function included.

## make:auth

- The users test that `make:auth` writes boots the App with `testApp`, so its template names the App. The drift test writes mini-shopify's `Shops` as `{{app}}`. `make:auth` fills it with the first `export const X = App.make(` in `infra/app.ts`, else `Web`, as create-spacefn names the App. This is the one change to a CLI verb; `make:*` belongs to phase 7.
- Phase 5's note that the test passes `secure: false` no longer holds. The test boots the entry's own `Auth.session`, and the cookie jar ignores `Secure`.

## Left as they were

- spacefn's own tests that serve a manifest's routes without an entry use a private `test/serve.ts`, the old `testApp(manifest, services)`. It is not exported.
- `Queue.memory` with `QueueInbox`, and `Mail.memory` with `MailOutbox`, stay in `spacefn` as Capabilities' memory implementations. They are no longer exports of `spacefn/testing`.
- No `space test` verb: `pnpm test` runs Vitest. The CLI verbs are phase 7.
