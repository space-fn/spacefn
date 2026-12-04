# Phase 10 settles the Toolbox this way

Phase 10 of the v0.12.0 spec added the Toolbox: `Http.fake`, Features, API tokens, `Crypt`, live validation, `/up`, persisted caches and circuit breakers. The spec left some choices open. This records how each went. A Features screen in Observe is phase 9's.

## HTTP fake

- `testApp(App, { http: Http.fake({...}) })` replaces the memory Platform's `HttpClient`. A pattern is `"host/path"` with `*` for any characters, after an optional method; the first that matches answers. A request none matches fails the test with the patterns it tried.
- An answer is a web `Response` (`Http.json`, `Http.text`, `Http.status`) or a function of the request, so a fake needs no Effect.
- Without `http`, a test App's requests reach the network, as before.

## Http.client and the breaker

- `Http.client({ breaker: { failures, reset } })` keeps one breaker per host, in memory, per instance: a Worker or Lambda that restarts starts closed. Sharing one through Kv would cost a read per request.
- The breaker counts transport errors and 5xx answers. Open, it fails at once; after `reset` one call probes it.
- Its state is the `http.breaker.state` gauge with a `host` attribute: 0 closed, 1 half-open, 2 open. Observe reads it like any metric; no breaker screen was added.

## Features

- A Feature's scope is any value; its key is its `id`, or `key: (scope) => string`. A scope without an `id` and no `key` is a defect.
- A value is decided once: `resolve` runs the first time a scope is checked, and its answer is stored on Kv as `"1"` or `"0"`. Without `resolve` a Feature is off.
- Everyone's value is the scope `*`, stored like a scope's, and overrides every scope. `space feature:activate <name>` sets it; `--for <key>` sets one scope. `Feature.forget` drops a value so `resolve` decides again.
- Kv lists no keys, so there is no "every scope of a Feature" query, and so no purge.

## API tokens

- `Auth.session({ user, tokens: true })` turns them on; the default table is `personal_access_tokens` in the users database, and `space make:auth` writes its migration. `tokens: { table }` names another.
- `Auth.token({ user, abilities, name?, expiresIn? })` takes the user, not its class, and gives the token once. The row's id is the token's SHA-256, so nothing that could sign in is stored.
- A request's session cookie is read first, as the browser sends it; without one, its `Authorization: Bearer` token. The `csrf` middleware, where an App uses it, does not exempt Bearer requests.
- `Auth.can(ability)` is an access policy: nobody signed in is a 401, a token without the ability is a 403. A session may do every ability; tokens are for programs, abilities narrow them. `"*"` is every ability.
- Abilities are typed once through `Register` in `spacefn/ui`, like the user. No OAuth server.

## Crypt

- `Crypt.Key` is `Env.secret("APP_KEY")`, a base64url 32-byte key, and `Crypt.PreviousKeys` is `APP_PREVIOUS_KEYS`, comma-separated. They are Resources the App lists in `uses`, exported from `infra/env.ts` like any env, so an App that doesn't encrypt reads no key.
- AES-256-GCM through `effect/crypto`'s `Aead`, with a random 96-bit nonce. A ciphertext is `v1.<nonce>.<ciphertext>` in base64url; the version names the format. Decrypting tries `APP_KEY`, then each previous key.
- `Crypt.encrypted(schema)` is a Model field whose column holds the ciphertext. Equal values encrypt differently, so it can't be searched or be unique.
- `space key:generate` writes the key to `.env`; `--rotate` moves the old one to `APP_PREVIOUS_KEYS`. Re-encrypting rows under the new key is the app's own job.
- `testApp` sets a fresh `APP_KEY` unless `env` gives one.

## Live validation

- `Command.make(name, { ..., precheck: true })` adds `Command.precheck`, a Query over the same payload with every field optional. It answers field errors and never runs the handler.
- The server side is `Api.handle({ SignUp: { handle, precheck } })`. The Command's Schema checks the fields sent first; `precheck` gets only those that passed and answers more errors, e.g. a taken email. Without a `precheck` there, only the Schema runs.
- `Form.of(Command, { required?, precheck?: [fields], mode? })` builds an effect/ui `Validation` from the payload Schema: each field checked on blur by its own Schema, required unless optional. `precheckArgs` gives the Query's args once the named fields pass, so the page asks the server only for values worth asking about; the page debounces it as any Query.
- Form values are the payload's encoded types: a `Redacted` password is a string.
- The create-spacefn template's todo form keeps its hand-written check, since one field gains nothing; mini-shopify's sign-up uses `Form.of` with an email precheck.

## Health

- `/up` is built into every App's `httpLayer`, not a route file: no middleware runs around it, so a load balancer needs no session. A route at `app/routes/up.ts` would clash with it.
- `?deep` pings each database the App opened (`select 1`) and each Bucket (`list` of one key), five seconds each, and answers `{ status, checks: { "database:<name>": "up" | "down", ... } }`, 503 when one is down. The cause goes to the log, not the answer. Queues and env aren't pinged: a queue has no cheap ping on every Platform, and env is read at boot. A `manual` database isn't pinged, since the App may not have opened it.
- Platform health checks: the Bun Dockerfiles (the template's and the examples') get a `HEALTHCHECK` that fetches `/up`. It lives in the user's Dockerfile rather than the Node Platform's Container, since it calls the runtime. Lambda Function URLs and Cloudflare Workers have no health checks to point; the deployment docs point an uptime check at `/up?deep`.
- The template's `/health` route is gone in favour of `/up`.

## Persisted caches

- The spec's `Cache.key(name, schema, { persisted: true })` isn't added: `Cache.key` stores on Kv, and every Platform's Kv already persists (the state database on Node, Workers KV, DynamoDB). Every cache already survives a restart.
- For effect's `PersistedCache` (an in-memory cache in front, concurrent lookups of a key run once), `Cache.persistence` is a `Persistence` Layer on Kv, keyed `persist:<storeId>:<key>`. Kv lists no keys, so its `clear` fails; `invalidate` each key instead.
