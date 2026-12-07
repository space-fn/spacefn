---
icon: lock
---

# Auth

Most apps need to know who is calling: the todo app shows each user their own todos, and only the owner may change one.

`space make:auth` writes a users module into your app, on the Auth Capability: cookie sessions over your own tables. Why generate it, and not hide it in spacefn? Sign-up and sign-in differ from app to app, so the module is yours to change. The building blocks under it (passwords, rate limits, TOTP, signed tokens, OAuth) work on their own too. All of it runs on Workers and Node alike.

```bash
space make:auth
```

## Passwords

```ts
const hash = yield* Password.hash(password); // fails with WeakPassword under 12 characters
const { valid, needsRehash } = yield* Password.verify(password, user.password);
```

PBKDF2-SHA256 at 100,000 iterations, the most Workers allow, on every Platform, so a hash made on one verifies on the others. That is below OWASP's advice, so rate-limit sign-in (below).

On Node and AWS pass `{ iterations: RECOMMENDED_ITERATIONS }` (600,000) to both `hash` and `verify`; a Worker can't verify such a hash, so keep the default if the App may move to Cloudflare. The stored hash records its parameters, so they can change later without breaking old hashes; `needsRehash` says when to store a new one. Both take a `pepper`, a secret from your env mixed in so a stolen database alone can't be brute-forced.

A password is NFKC-normalized before it is hashed or checked, so the same password typed on two devices matches, and its 12 are characters as the user counts them (an emoji is one). `verify` treats a stored value that isn't its own hash as a defect, not as a wrong password. If you imported users with another library's hashes, ask `Password.isHash(user.password)` first: when it is `false`, check the password with that library and store `Password.hash` of it once it passes.

## Users and sessions

`space make:auth` writes a users module your app owns: the `User` Model and its migration (users and sessions), sign-up, sign-in, sign-out and password-reset Commands with their Pages, email verification through a Job and Mail, and a test. It never overwrites a file, and it prints what to add to the files that are yours:

```ts [app/entry.ts]
import { app, Auth, resources, Schedule } from "spacefn";
import { platform } from "spacefn/platform";

import { SendPasswordReset, SendVerification } from "#modules/users/jobs.ts";
import { User } from "#modules/users/models.ts";
import { manifest } from "#space/manifest.ts";

export default app(manifest, {
	services: [platform(manifest), resources(manifest), Auth.session({ user: User })],
	jobs: [SendVerification, SendPasswordReset],
	schedule: [Schedule.dailyAt("03:00").run(Auth.deleteExpiredSessions)],
	// ...
});
```

Add `AuthSecret`, `AppUrl` and `AuthMail` from `infra/auth.ts` to the App's `uses`, set `AUTH_SECRET` (`openssl rand -base64 32`) and `APP_URL` (the App's own address, which the mailed links start with) in `.env`, and run `space migrate`. With several databases, pick one with `space make:auth --db main`. In a Stack of several Apps, name the App that serves sign-in with `space make:auth --app web`: its Pages go to `app/web/routes/` and import from `#space/web/...`.

`Auth.session({ user })` is the Auth Capability. Sessions live in a `sessions` table of the user Model's database: `id`, `user_id`, `expires_at` and `last_seen_at`. Only a hash of each token is stored, so a leaked table signs nobody in. Its options:

- `policy`: `{ absolute: "30 days", idle: "7 days" }` are the defaults.
- `cookie`: the cookie's name, `session` unless set. The cookie is HttpOnly, Secure and SameSite=Lax; when it isn't `session`, pass its name to the entry's `csrf: { cookie }` too. Name it `__Host-session` when other sites run on sibling subdomains of yours: a browser takes a `__Host-` cookie only from the App's own host over https, so a sibling can't plant a session. It can't be used over plain http, so not with `secure: false`.
- `secure: false`: only for plain http that isn't `localhost`. Browsers accept a Secure cookie from `http://localhost`.
- `table`: the sessions table, `sessions` unless set.

Register the User so the signed-in user is typed everywhere; `make:auth` writes this beside the Model:

```ts [modules/users/models.ts]
declare module "spacefn/ui" {
	interface Register {
		user: User;
	}
}
```

Then, in any handler:

- `Auth.user`: the signed-in user, or a `401`.
- `Auth.userOption`: the signed-in user as an `Option`.
- `Auth.login(user)`: a new session, and its cookie on the response.
- `Auth.logout`: ends this session and expires the cookie.
- `Auth.logoutAll(user)`: ends every session of the user. After a password reset pass `{ tokens: true }`, which also revokes their API tokens.
- `Auth.deleteExpiredSessions`: deletes the sessions past either timeout, and the expired API tokens; run it from `schedule`.

These read `Auth` from the context, so a handler that uses them needs `Auth.session` in the entry's `services`; nothing is global.

### Who may call

`access` on a Page, Query, Command or Endpoint checks the user before the handler runs, and the handler gets them as `user`, typed by the access. A policy is a plain function of the user and the payload:

```ts [modules/todos/api.ts]
import { Effect, Schema } from "effect";
import { Command } from "spacefn/ui";

import type { User } from "#modules/users/models.ts";

/** Only the owner may archive a todo. */
const ownsTodo = ({ user, payload }: { readonly user: User; readonly payload: { readonly id: number } }) =>
	Effect.map(Todo.findOrFail(payload.id), (todo) => todo.userId === user.id);

export const ArchiveTodo = Command.make("ArchiveTodo", {
	payload: { id: Schema.Number },
	access: { authenticated: ownsTodo }, // a signed-in user the policy allows: else 401, or 403
});
```

| `access`                    | Who gets in                                                   |
| --------------------------- | ------------------------------------------------------------- |
| `"anyone"`                  | everyone                                                      |
| `"authenticated"`           | a signed-in user, else `401`                                  |
| `{ authenticated: policy }` | a signed-in user the policy allows, else `401` or `403`       |
| a policy alone              | whoever it allows; `user` is `undefined` for nobody signed in |
| `Auth.can("todos:read")`    | a user whose session or [API token](#api-tokens) may do it    |

A policy alone suits a webhook, which checks a signature instead of a user.

A Page with `"authenticated"` sends a visitor who isn't signed in to `/login` with a `303`, and `?to=` the page they asked for: `/login?to=%2Finvites%2F42`. The login Page that `make:auth` writes goes back there after sign-in, if it's a path on this site. For a whole folder, put the `authenticated` middleware in its `_middleware.ts`; it redirects a `GET` to `/login` and answers anything else with `401`:

```ts [app/routes/admin/_middleware.ts]
import { authenticated } from "spacefn";

export default authenticated;
```

### Verification and reset mail

`make:auth`'s sign-up dispatches `SendVerification`, and its forgot-password Command dispatches `SendPasswordReset`. They are Jobs on the `auth-mail` queue that send Mailables, so a slow mail provider doesn't hold the request. The links are [signed tokens](#signed-tokens) under `APP_URL`. A reset link works once: its subject holds a digest of the current password hash, so it stops matching once the password changes. A reset also signs the user out of every other session and revokes their API tokens. Following a verification link sets the User's `email_verified_at`, in epoch ms; it's `null` until then. The link holds a digest of the email it was mailed to, so it doesn't verify an address the user changed to later.

Sign-up says when an email has an account already (a `Conflict`, and the form's check as the visitor types), counted per client address so it can't list who has one. Forgot-password answers the same either way, and in the same time: it dispatches the Job for any email, and the Job looks the account up. If who has an account is itself a secret in your App, change `signUp` in `modules/users/users.ts` to answer the same either way too, and mail the address instead.

### API tokens

`Auth.session({ user: User, tokens: true })` lets a request carry an API token as `Authorization: Bearer <token>` instead of the cookie. `space make:auth` writes the migration of their table, `personal_access_tokens`.

```ts
const token = yield* Auth.token({ user, abilities: ["todos:read"], name: "CI" });
```

Give the token to the user then: only its hash is kept. An Endpoint, Query or Command with `access: Auth.can("todos:read")` takes a signed-in user whose request may do it: a token that lists the ability (or `"*"`), or a session, which may do everything. Nobody signed in is a 401; a token without the ability is a 403.

`Auth.tokens(user)` lists a user's tokens for a page where they manage them: each one's `id`, `name`, `abilities`, `expiresAt` and `lastUsedAt`. The `id` is the token's hash, which signs nobody in. `Auth.revokeToken(user, id)` revokes that one and `Auth.revokeTokens(user)` all of them. `Auth.deleteExpiredSessions` also deletes the tokens past their `expiresIn`.

Abilities are checked only where a route asks with `Auth.can`: `access: "authenticated"` takes any token of the user, whatever it lists. So give every route a token should not reach an `Auth.can`.

`Auth.token` called in a request that a token signed in fails with `Forbidden` for abilities that token lacks, so a token can't issue itself a stronger one. Nor a longer-lived one: the new token expires no later than the token that made it, whatever its `expiresIn`. A request signed in by a session cookie gives a token the `expiresIn` it asks for.

Name the abilities once, and `Auth.token` and `Auth.can` check them:

```ts
declare module "spacefn/ui" {
	interface Register {
		abilities: "todos:read" | "todos:write";
	}
}
```

## Rate limiting

Sign-in is where an attacker guesses passwords, so limit how often it can be tried:

```ts
const address = yield* clientNetwork;
yield* rateLimit(`sign-in:${email}:${address}`, { limit: 5, window: "15 minutes" });
yield* rateLimit(`sign-in:${email}`, { limit: 50, window: "15 minutes" });
yield* rateLimit(`sign-in:${address}`, { limit: 20, window: "15 minutes" });
```

Past the limit it fails with `TooManyRequests`, a `429` with `Retry-After`. Limit by what you protect: the account and the address. Keep the small count on the two together: a small count on the email alone lets anyone lock its owner out with wrong guesses. See [Services](6-services.md).

## Two-factor codes (TOTP)

```ts
const secret = Totp.newSecret(); // store it as a secret
const qr = Totp.uri({ secret, issuer: "Todo", account: user.email }); // show as a QR code
const check = yield* Totp.verify(code, secret, { afterStep: user.lastTotpStep }); // { valid, step }
```

Codes from authenticator apps (RFC 6238). `verify` accepts a step either side for clock drift and refuses steps at or before `afterStep`, so store the `step` it returns and a code can't be used twice; without `afterStep` a code works again until it expires. It ignores spaces and dashes in the code, and takes a `window` of 10 steps at most.

`Totp.recoveryCodes()` gives eight codes for the day the phone is lost. Show them once, store each one hashed with `Password.hash`, and delete a code when it is used. Rate limit the route that checks a code, as you do sign-in: six digits are a million guesses.

## Signed tokens

For links in emails: verification, password reset, invites.

The todo app mails an invite link to share a list:

```ts [modules/todos/invites.ts]
import { Effect } from "effect";
import { SignedToken } from "spacefn";

import { AuthSecret } from "#infra/auth.ts";

export const inviteLink = (list: { readonly id: number }) =>
	Effect.gen(function* () {
		const secret = yield* AuthSecret;
		const token = yield* SignedToken.sign({ purpose: "invite", subject: String(list.id) }, secret, "7 days");
		return `/invites/${token}`;
	});

/** The list an invite is for; fails with InvalidToken when forged, expired or for another purpose. */
export const acceptInvite = (token: string) =>
	Effect.gen(function* () {
		const claims = yield* SignedToken.verify(token, yield* AuthSecret, "invite");
		return Number(claims.subject);
	});
```

HMAC-signed, with a purpose, an expiry and a unique `jti`. A link works until it expires unless you record its `jti` when it is used and refuse it the next time; `make:auth`'s reset link is tied to the user's current password instead, so it stops working once the password changes.

To change the secret without breaking links already sent, sign with the new one and give `verify` both, `[newSecret, oldSecret]`, until the old one's links have expired. The secret needs 32 characters or more: `openssl rand -base64 32`.

## Sign in with Google, GitHub or Facebook

```ts [modules/users/google.ts]
import { Effect } from "effect";
import { Auth, OAuth, redirect } from "spacefn";

import { GoogleClientId, GoogleClientSecret, Origin } from "#infra/env.ts";

const google = Effect.gen(function* () {
	return OAuth.google({
		clientId: yield* GoogleClientId,
		clientSecret: yield* GoogleClientSecret,
		redirectUri: `${yield* Origin}/auth/google`,
	});
});

/** Sends the browser to Google, or, on its way back, signs the user in. */
export const signIn = Effect.gen(function* () {
	const provider = yield* google;
	if (!(yield* provider.isCallback)) return yield* provider.start;
	const profile = yield* provider.finish; // { provider, id, email, emailVerified, name, avatarUrl }
	const user = yield* findOrCreateUser(profile); // by profile.provider + profile.id
	yield* Auth.login(user);
	return provider.clear(redirect("/"));
});
```

```ts [app/routes/auth/google.ts]
import { Endpoint } from "spacefn";

import { signIn } from "#modules/users/google.ts";

export default Endpoint.get({ access: "anyone" }).handle(() => signIn);
```

The code flow with PKCE and a state cookie, so a callback only completes a sign-in this browser started. `OAuth.github` and `OAuth.facebook` work the same, and `oauthProvider(spec, client)` builds others. Match existing accounts by email only when `emailVerified` is true; Facebook never says so.

The provider gets 10 seconds to answer the code exchange and 10 more for the profile (`timeout` on the client changes it); past that `finish` fails with an `OAuthError`. `OAuth.facebook` calls Graph API `v23.0`. Facebook retires a version about two years after it comes out, so pass a newer `graphVersion` when it nears its end.
