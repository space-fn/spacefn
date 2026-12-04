# Phase 5 settles users this way

Phase 5 of the v0.12.0 spec replaced `sessionAuth({ lookup, touch })` and its `auth.user`, `requireUser`, `create`, `signIn` and `signOut` with the Auth Capability and the `space make:auth` scaffold. None of the old API stays as a shim. Password, OAuth, Totp, SignedToken and `rateLimit` are unchanged building blocks. The spec left some choices open, and some of what it asked for belongs to later phases. This records how each went.

## The Auth Capability

- `Auth.session({ user, table?, cookie?, policy?, secure? })` is a Layer that the entry's `services` lists after `resources(manifest)`. It is the only way a request gets a user; there is no global ([ADR 0001](0001-explicit-and-typed-not-magic.md)). `Auth.user`, `Auth.userOption`, `Auth.login`, `Auth.logout`, `Auth.logoutAll` and `Auth.deleteExpiredSessions` read it from the context, so a handler that uses one needs `Auth` in its requirements.
- The sessions live in a table of the user Model's database, `sessions` by default: `id`, `user_id`, `expires_at` and `last_seen_at`, in epoch ms. The `id` is the SHA-256 of the cookie's token, so a leaked table signs nobody in. `make:auth` writes the table's migration with the users table.
- A session ends at the absolute timeout from sign-in (30 days) or the idle timeout from the last request (7 days). `last_seen_at` is written at most once an hour per session.
- `Auth.login` and `Auth.logout` don't take a response. They set the cookie on whatever response the request ends with, through a pre-response handler. That lets a Command, which never sees its response, sign someone in.
- `Auth.logoutAll(user)` deletes every session of the user. `make:auth`'s password reset calls it, then signs in again, so whoever knew the old password is signed out.
- `Auth.deleteExpiredSessions` runs from the entry's `schedule`, daily in `make:auth`'s next steps.
- `secure` defaults to `true`. Browsers accept a Secure cookie from `http://localhost`, so local dev needs no flag. `make:auth`'s test passes `secure: false` because `testApp`'s requests aren't from a browser.

## Typing the user

- The app registers its user type once: `declare module "spacefn/ui" { interface Register { user: User } }`, beside the Model. `Auth.user`, policies and handlers' `user` are that type.
- A handler's `user` is typed by its access: `User` for `"authenticated"` and `{ authenticated: policy }`, `User | undefined` for `"anyone"` and a bare policy.
- `{ authenticated: policy }` is new: it needs a signed-in user before the policy runs, so the policy gets a `User`, not `User | undefined`. A bare policy still decides for nobody signed in too, as a webhook's signature check does.

## Middleware

- `authenticated`, exported from `spacefn`, is middleware for a `_middleware.ts`. A `GET` from nobody signed in is sent to `/login` with a `303`, as a Page with `"authenticated"` access is. Anything else gets a `401`.
- `/login` is fixed, the path `make:auth` writes. Making it an option is left until an app needs it.

## Mail

- Verification and password-reset mail are sent by two Jobs, `SendVerification` and `SendPasswordReset`, on the `auth-mail` queue, through the Mail Capability ([ADR 0008](0008-phase-4-background.md)). They are the app's files, written by `make:auth`, not spacefn's.
- Their links are SignedTokens under `APP_URL`, signed with `AUTH_SECRET`. The Job runs outside the request, so it can't ask the request for its origin.
- A reset link works once without a table of used tokens: its subject is the user's id and a digest of the current password hash. Once the password changes, the subject no longer matches.

## The router

- A verification link carries its token in a path segment, `/verify-email/:token`. find-my-way's default 100-character limit on a parameter turned it into a 404. `routerConfig` raises the limit to 1024, and `testApp`, Node and the Cloudflare worker all pass it to `HttpRouter.toWebHandler`. This touched the http core, outside the users area.

## `space make:auth`

- The templates are mini-shopify's users module, its routes, `infra/auth.ts` and its migration, with the database name as `{{db}}`. `make-auth-templates.ts` is generated, and `test/infra/make-auth.test.ts` fails when it drifts from the example. `UPDATE_TEMPLATES=1` rewrites it. So the scaffold is code that is type-checked and tested in a real app.
- It writes the module for the only folder in `database/`, or for `--db`. It never overwrites a file, and it skips the migration when one named `*_create_users.ts` exists.
- It doesn't edit `app/entry.ts`, `infra/app.ts` or `.env`. Those are the user's ([ADR 0001](0001-explicit-and-typed-not-magic.md)), so it prints what to add to each.
- It writes no OAuth. The guide shows OAuth as a recipe on `Auth.login`, because every provider needs its own client id and secret.

## Left for later phases

- **Phase 6 (testing):** `testApp`'s `.rpc` sends no cookie, and there is no `actingAs`. `make:auth`'s test keeps its own cookie jar and shares the app's services through a `ManagedRuntime`, to run the mail Jobs. `actingAs(user)` can call `Auth.login` inside the app's runtime.
- **Phase 7 (CLI):** `make:auth` is a single command with a hook comment in `cli.ts`, to fold into the `make:*` verbs.
- **Phase 8:** Cache and Bucket. Nothing in auth needs them yet.
