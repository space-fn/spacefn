---
icon: route
---

# Endpoints and middleware

## Endpoints

An Endpoint answers one HTTP method at one URL. Use it for webhooks, public APIs and Datastar; a page people visit is a [Page](3-pages.md) instead. Each Endpoint says what it reads, who may call it, and has a handler. Export one, or an array with one per method. The Endpoint reads the request and calls the feature's code in `modules/`, which does the work (see [Conventions](../2-conventions.md#where-code-goes)).

Why put the work in `modules/` and not in the route file? So a Page, a Job or a test can call the same code, and the route file stays a short list of what it accepts.

```ts [modules/todos/todos.ts]
import { Effect } from "effect";

import { Todo } from "./models.ts";

/** The todo, or a NotFound, which the Endpoint answers with a 404. */
export const find = (id: number) => Todo.findOrFail(id);

export const remove = (id: number) => Effect.flatMap(Todo.findOrFail(id), (todo) => todo.delete());
```

```ts [app/routes/todos/[id].ts]
import { Schema } from "effect";
import { Endpoint } from "spacefn";

import * as Todos from "#modules/todos/todos.ts";

// /todos/:id
const params = { id: Schema.FiniteFromString };

export default [
	Endpoint.get({ params, access: "anyone" }).handle(({ params }) => Todos.find(params.id)),
	Endpoint.delete({ params, access: "authenticated" }).handle(({ params }) =>
		Todos.remove(params.id),
	),
];
```

`Endpoint.get`, `.post`, `.put`, `.patch`, `.delete` and `.options` make one each. Two for the same method in one file is an error at startup.

What the handler returns becomes the response:

| Returned                                 | Response         |
| ---------------------------------------- | ---------------- |
| a value                                  | JSON             |
| a string                                 | `text/plain`     |
| `` html`...` ``                          | `text/html`      |
| nothing (`undefined`)                    | `204 No Content` |
| an `HttpServerResponse`, `redirect("/")` | sent as it is    |

To type the response, declare it with `success`: the handler must return that Schema's type, and the value is encoded with it before it is sent as JSON. Both `success` and `errors` (see [Errors](#errors)) are optional.

```ts [app/routes/todos/[id].ts]
Endpoint.get({ params, success: Todo, access: "anyone" }).handle(
	({ params }) => Todos.find(params.id),
);
```

A method the file doesn't handle is `405` with an `Allow` header, and an unknown URL is `404`.

`redirect(to)` answers `303`, or the status you give: `redirect("/todos", 302)`. `to` is a path of your App, so `redirect(query.next)` can never send a visitor to another site; anything else throws. For another site's URL that your own code chose, a checkout page say, pass `redirect(url, { external: true })`.

Paths match exactly as written: `/Todos` is not `/todos`. A path with doubled or trailing slashes (`//todos/`) is redirected with a `308` to the one without, so each Page and Endpoint has one URL.

Every answer that sets no `Cache-Control` of its own gets `private, no-cache`: a CDN or proxy won't keep it, and the browser asks again before reusing it. Set the header yourself on what may be cached: `HttpServerResponse.setHeader("cache-control", "public, max-age=300")`.

## Input

Declare what the Endpoint reads, and the handler gets it decoded as `{ params, query, body, user }`; input that doesn't decode never reaches your code.

- `params`: each path parameter, bound to a [Schema](https://effect.website/docs/schema/introduction) that decodes the segment or to a Query that loads the record, as a Page's are. One that names nothing is a `404`, not a `400`.
- `query`: a Schema for the query string. Repeated keys arrive as arrays.
- `body`: a Schema for JSON, a URL-encoded form, or multipart, with `limits` for uploads. Files arrive as `Upload`s; check them with the `Upload` schema. Too large is `413`, an unexpected content or file type `415`, anything that doesn't match `400` with the issues listed by field. The defaults: a body of 1 MiB, or 11 MiB for multipart (`maxBytes`), 10 files of 10 MiB each (`maxFiles`, `maxFileBytes`), 1000 fields in a form (`maxFields`) and 1 MiB for a multipart text field (`maxFieldBytes`).

The Platform has a limit of its own before these, which raising `limits` can't pass:

| Platform   | Largest request                                                   |
| ---------- | ----------------------------------------------------------------- |
| Cloudflare | 100 MB on the Free and Pro plans, more on Business and Enterprise |
| Bun        | 128 MiB under Bun, its default; none of its own under `node`      |

A file larger than the Platform's limit can't go through the App.

Use `Schema.FiniteFromString` for numbers in params and forms. `Input.params`, `Input.query` and `Input.body` read the same from anywhere in the request, such as middleware.

## Access

Every Endpoint says who may call it:

- `"anyone"`: no check.
- `"authenticated"`: a signed-in user, or `401`. The handler gets them as `user`.
- a Check, `({ user, payload, params }) => Effect<boolean>`: `false` is a `403`.
- `{ authenticated: check }`: signed in, or `401`, and then the Check. `ApiToken.can("todos:delete")` makes one that checks an API token's abilities; see [Auth](8-auth.md).

spacefn checks the sign-in before reading anything, then loads the params (one that names nothing is a `404`), then runs the Check, and only then reads the search params and body. The Check gets the params as loaded, a Query param's record and all, and `payload`, the raw path params as strings.

Here only the todo's owner may rename it. `FindTodo` is the Query from [Pages](3-pages.md#queries-and-commands), so `params.todo` is the todo itself:

```ts [app/routes/todos/[id].ts]
import { Effect, Schema } from "effect";
import { ApiToken, Endpoint } from "spacefn";

import { FindTodo } from "#modules/todos/api.ts";
import * as Todos from "#modules/todos/todos.ts";

export default [
	Endpoint.patch({
		params: { todo: FindTodo },
		body: Schema.Struct({ title: Schema.NonEmptyString }),
		access: { authenticated: ({ user, params }) => Effect.succeed(params.todo.userId === user.id) },
	}).handle(({ params, body }) => Todos.rename(params.todo, body.title)),
	Endpoint.delete({
		params: { id: Schema.FiniteFromString },
		access: ApiToken.can("todos:delete"),
	}).handle(({ params }) => Todos.remove(params.id)),
];
```

`user` has your app's User type once [`make:auth`](8-auth.md) registers it; until then it's a plain `object`.

## Errors

Fail with spacefn's errors and they become their status:

| Error                  | Status                  |
| ---------------------- | ----------------------- |
| `BadRequest`           | 400                     |
| `Unauthorized`         | 401                     |
| `Forbidden`            | 403                     |
| `NotFound`             | 404                     |
| `Conflict`             | 409                     |
| `PayloadTooLarge`      | 413                     |
| `UnsupportedMediaType` | 415                     |
| `TooManyRequests`      | 429, with `Retry-After` |
| `ServiceUnavailable`   | 503, with `Retry-After` |

The body is JSON, `{ "error": "NotFound", "message": "No todo 7" }`. A browser navigating to a page gets an HTML [error page](#error-pages) with the same status instead. They're schema-backed tagged errors, so `Effect.catchTag("NotFound", ...)` works. Each class carries its status in Effect's `httpApiStatus` annotation.

A handler that calls an outside service can fail with `ServiceUnavailable` when it is down, naming it: `new ServiceUnavailable({ message: "GitHub is down", retryAfterSeconds: 30 })`. Without a `message`, the error page shows the Kit's words, as `space down` does. A Query or Command lists any of these in its `errors`; `api.ts` imports them from `spacefn/ui`.

For an error of your own, give its class an `httpApiStatus` and list it in the Endpoint's `errors`. It is answered with that status and its fields as JSON, `{ "error": "OutOfStock", "sku": "A1" }`:

```ts
class OutOfStock extends Schema.TaggedError<OutOfStock>()(
	"OutOfStock",
	{ sku: Schema.String },
	{ httpApiStatus: 409 },
) {}

Endpoint.post({ body: Order, errors: [OutOfStock], access: "authenticated" }).handle(
	({ body }) => Orders.place(body),
);
```

Effect's own `HttpApiError` classes, such as `HttpApiError.Conflict`, carry the annotation too, so they can be listed as they are. spacefn's errors above need no listing. Any other failure, an error class you didn't list included, and any defect is logged with its full cause and answered with an opaque `500`, so internals never reach the client.

### Error pages

A browser gets the Kit's error page for a status: its words in the request's Locale and a link home, styled even in an App without the Kit. To show your own, add one of these to `app/routes/`:

- `_404.ts` for a URL nothing serves and for a `NotFound`, from a Page's `notFound` too.
- `_500.ts` for a failure nothing handled. It never gets the failure, so no details leak; in `space dev` you see the cause instead.
- `_503.ts` while the App is [down for maintenance](../7-reference/2-cli.md#maintenance).

Each one's default export is a GET Endpoint anyone may see, and spacefn sets its status:

```ts [app/routes/_404.ts]
import { Effect } from "effect";
import { Endpoint } from "spacefn";
import { html } from "spacefn/html";

export default Endpoint.get({ access: "anyone" }).handle(() =>
	Effect.succeed(html`<h1>Nothing here</h1><a href="/">Home</a>`),
);
```

An API call and an Endpoint called with `fetch` keep their JSON. When your page fails, the Kit's shows instead.

## Middleware

A `_middleware.ts` file wraps requests. `next` is the rest of the request: run code before it, change its response after, or answer without it.

```ts [app/routes/_middleware.ts]
import { Effect } from "effect";
import { HttpServerResponse } from "effect/http";
import { Middleware } from "spacefn";

export default [
	Middleware.make((next) => Effect.tap(next, () => Effect.logDebug("answered"))),
	Middleware.make((next) => Effect.map(next, HttpServerResponse.setHeader("x-frame-options", "DENY"))),
];
```

Export one middleware, or an array that runs in order, the first outermost.

CSRF protection needs no middleware: it is on in every App by default, and `csrf` in the entry's `App.entry` configures it. See [CSRF](#csrf).

Every response already has these headers, unless it sets its own:

| Header                              | Value                                             |
| ----------------------------------- | ------------------------------------------------- |
| `X-Content-Type-Options`            | `nosniff`                                         |
| `X-Frame-Options`                   | `SAMEORIGIN`                                      |
| `Referrer-Policy`                   | `strict-origin-when-cross-origin`                 |
| `Cross-Origin-Opener-Policy`        | `same-origin`                                     |
| `X-Permitted-Cross-Domain-Policies` | `none`                                            |
| `Strict-Transport-Security`         | `max-age=31536000; includeSubDomains`, over https |
| `Cache-Control`                     | `private, no-cache`                               |

The `Strict-Transport-Security` default covers the host's subdomains too. If one of them is still served over plain http, set your own value here.

There is no default `Content-Security-Policy`, because it depends on what the App loads: set one in a middleware. For a policy that allows scripts by nonce, give the response's nonce to what spacefn writes: `assets("site", { nonce })` and `themeHead({ nonce })` from `spacefn/kit/html`. Datastar runs the expressions in `data-*` attributes as code, so a Datastar page needs `'unsafe-eval'` in `script-src`, and a script sent with `Datastar.executeScript` is an inline script the policy must allow. The document of an Effect UI page takes no nonce yet.

Escaping keeps a value from breaking out of its attribute; it does not make a URL safe. `html` writes an `href` or `src` as you give it, so a link to a URL a visitor typed, such as a website field, can be `javascript:…`, which runs as your page when clicked. Check such a URL before you save or draw it: parse it with `new URL` and keep only `http:` and `https:` (and `mailto:` where you mean it). The Kit's components write `#` in place of a `javascript:` or `vbscript:` URL in `href`, `src`, `action` and `formaction`; attributes you add yourself are written as given.

- `app/routes/_middleware.ts` wraps every request, Pages and Endpoints alike, and the 404 for a URL nothing serves.
- One in a folder below wraps only the Pages and Endpoints in that folder and its subfolders, inside the outer ones. `app/routes/admin/_middleware.ts` guards `/admin/...` and nothing else. The check itself is shared code, in `lib/`:

```ts [lib/auth/admin.ts]
import { Effect, Redacted } from "effect";
import { HttpServerRequest } from "effect/http";
import { Unauthorized } from "spacefn/errors";

import { AdminKey } from "#config/env.ts";

/** Fails with a 401 unless the request carries the admin key. */
export const requireAdmin = Effect.gen(function* () {
	const request = yield* HttpServerRequest.HttpServerRequest;
	if (request.headers["x-admin-key"] !== Redacted.value(yield* AdminKey))
		return yield* new Unauthorized({ message: "Admins only" });
});
```

```ts [app/routes/admin/_middleware.ts]
import { Effect } from "effect";
import { Middleware } from "spacefn";

import { requireAdmin } from "#lib/auth/admin.ts";

export default Middleware.make((next) => Effect.andThen(requireAdmin, next));
```

A `(group)` folder works too, so `(account)/_middleware.ts` covers its pages without adding to their URLs.

### One Endpoint

Middleware is per folder. To guard a single Endpoint, give it an `access` Check; to guard one method, chain the check in its handler: `.handle(() => Effect.andThen(requireAdmin, Reports.clear))`.

### CSRF

On by default; `csrf` in the entry's `App.entry` configures it. Every App checks for cross-site requests, around all its Pages, Endpoints, Queries and Commands, with no middleware to add. It refuses state-changing requests (anything but `GET`, `HEAD` and `OPTIONS`) that a browser marks as cross-site, through `Origin` or `Sec-Fetch-Site`, with a `403`. Browsers always send one of them, so that covers login CSRF too. Requests with neither header come from other clients and pass, unless they carry the session cookie: `session`, Auth's default, or the name in `csrf({ cookie })`. `origins` lists other origins allowed to post, such as an admin site.

The options go in the entry, and `csrf: false` turns the check off, for an App that browsers on other sites are meant to call and that signs nobody in with a cookie:

```ts [app/entry.ts]
export default App.entry(manifest, {
	csrf: { cookie: "__Host-session", origins: ["https://admin.example.com"] },
});
```

`Middleware.csrf(...)` is also a middleware, only for a folder that needs stricter options than the rest: in `_middleware.ts` it runs a second check, inside the App's.

### CORS

A browser doesn't let a page on another origin read your responses unless the App says it may. `Middleware.cors` is the middleware that says so, for a folder: it answers the browser's preflight (`OPTIONS`) and adds the `access-control-*` headers.

```ts [app/routes/api/_middleware.ts]
import { Middleware } from "spacefn";

export default Middleware.cors({ origins: ["https://admin.example.com"] });
```

`origins: "*"` allows any origin; `credentials: true` lets the page send cookies and needs the origins named. `methods`, `headers`, `exposedHeaders` and `maxAge` (such as `"10 minutes"`) narrow or extend what a preflight allows.

CORS only opens reading. A change (`POST` and the like) from another origin still meets the CSRF check, so name the same origins in the entry's `csrf.origins`. A request that carries an API token (`Authorization: Bearer`) and no cookie passes the check from any origin.
