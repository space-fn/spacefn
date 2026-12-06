---
icon: test-pipe
---

# Testing

Tests sit next to the code they test, as `*.test.ts`: a feature's in its `modules/<feature>/` folder, shared code's in `lib/`. `npm test` runs every one in `app/`, `modules/` and `lib/` with Vitest, through `configs/vitest.ts`, which merges `configs/vite.ts` so the spacefn plugin runs too. They run in Node, in memory: no Worker, no Docker, no database server.

A test boots an App the way it runs. `testApp(Web)` takes the App from `infra/app.ts` and loads its `entry.ts`, with every service it lists, on the **memory Platform**: under Vitest, the plugin makes `spacefn/platform` give Kv, Blob, Queue, Bus, RateLimiter and Mail in memory, and a fresh in-memory SQLite database for each of the App's databases, with every migration applied. Tests are Effects, so they use `it.effect` from `@effect/vitest`.

```ts [modules/todos/todos.test.ts]
import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit } from "effect";
import { testApp } from "spacefn/testing";

import { Web } from "#infra/app.ts";

import { AddTodo } from "./api.ts";

describe("todos", () => {
	it.effect("adds a todo, and shows it on the page", () =>
		Effect.gen(function* () {
			const app = yield* testApp(Web);
			expect(yield* app.rpc(AddTodo, { title: "Ship" })).toEqual(Exit.succeed(1));
			const page = yield* app.fetch("/");
			expect(yield* Effect.promise(() => page.text())).toContain("Ship");
		}),
	);
});
```

Each `testApp` builds the App once, in the test's scope: a new one is a new, empty database, and the test's end releases it.

## What a test App gives

| Member                          | What it does                                                                 |
| ------------------------------- | ---------------------------------------------------------------------------- |
| `app.fetch(path, init?)`        | A request to the App's Pages, Endpoints and middleware; gives the `Response` |
| `app.post(path, fields)`        | A form post, as a browser sends one, for an Endpoint's `body`                |
| `app.rpc(Query, payload)`       | Calls a Query or Command as a page does, over RPC; gives its `Exit`          |
| `app.actingAs(user)`            | The same App, with every request and call made as `user`                     |
| `app.run(effect)`               | Runs an Effect with the App's services: a module's function, a factory       |
| `app.mail.sent(Mailable?)`      | The mail sent so far, or only one Mailable's                                 |
| `app.jobs.dispatched(Job?)`     | The Jobs dispatched so far, with their payload and how their run ended       |
| `app.events.dispatched(Event?)` | The Events dispatched so far                                                 |

### Queries and Commands

`app.rpc` sends the call the page's button would, through the same RPC endpoint, and decodes the answer: an `Exit` with the success value or a declared error. A Command checks its payload first, as the browser does, so a bad one ends in `FieldErrors`:

```ts
const exit = yield* app.rpc(CreateShop, { slug: "acme", name: "Acme" });
expect(exit).toEqual(Exit.succeed(shop));

const taken = yield* app.rpc(CreateShop, { slug: "acme", name: "Again" });
expect(Exit.isFailure(taken) && Cause.squash(taken.cause)).toBeInstanceOf(Conflict);
```

A defect, a refused `access` included, is a `Die` in the `Exit`, as the page sees it.

### Signed in

`app.actingAs(user)` gives the same App, sharing its database, where every `fetch` and `rpc` is made as `user`: `currentUser` and an `access` rule see them. The App itself stays signed out.

To test signing in itself, call the Commands: like a browser, the App keeps the cookies its responses set and sends them back, so after `app.rpc(SignIn, ...)` the next calls are the user's, until `app.rpc(SignOut)` expires the cookie. `make:auth`'s `modules/users/users.test.ts` does this.

The App keeps each cookie's name and value, and drops one that has expired (`Max-Age=0`, or an `Expires` in the past). It does not follow `Path`, `Domain` or `Secure`: every cookie goes back on every request, also over the test's plain `http://`. So a test can't show that a cookie is scoped to a path or left off an insecure request. Assert on the `set-cookie` header of the response for that.

```ts
const user = yield* app.run(UserFactory.create());
const exit = yield* app.actingAs(user).rpc(CreateShop, { slug: "acme", name: "Acme" });
```

### Factories and a module's code

`app.run` runs an Effect with the App's services, so a [factory](./5-database.md#factories) makes rows in the test's database, and a module's function runs without HTTP:

```ts
const app = yield* testApp(Web);
yield* app.run(ShopFactory.createMany(3));
expect(yield* app.run(Shops.list)).toHaveLength(3);
```

## Mail, Jobs and Events

`testApp` puts fakes over the entry's services. Each records what the App does, for the test to assert on:

- **Mail** goes to `Mail.memory`: nothing is sent. `app.mail.sent(WelcomeMail)` lists each message, rendered, with its `to`, `subject` and `html`.
- **Jobs** run inline: `dispatch` runs the Job at once, once, in the fiber that dispatched it, so a Command's test sees what its Jobs did. `app.jobs.dispatched(NotifyAdmin)` lists each, with its `outcome` (`"done"`, or `"failed"` when its run failed). `testApp(Web, { jobs: "record" })` only records them. Inline is not how a queue runs a Job: a `delay` is ignored, a Job that fails is not tried again (no `tries`, no `backoff`), and it runs inside the dispatcher's transaction, where a deployed Job runs later and on its own. Test what a Job does on failure by running it yourself, and use `jobs: "record"` when the code after `dispatch` must not see the Job's work.
- **Events** run their listeners, from the entry's `listen`, as in the app; `app.events.dispatched(ShopCreated)` lists each.

```ts
yield* app.rpc(CreateShop, { slug: "acme", name: "Acme" });
expect(app.events.dispatched(ShopCreated)).toHaveLength(1);
expect(app.mail.sent(ShopOpenedMail)).toMatchObject([{ subject: "New shop: Acme" }]);
```

## The network

`testApp(App, { http: Http.fake({...}) })` answers the App's outgoing requests: the first pattern that matches answers, and a request none matches fails the test. Without `http`, every outgoing request fails the test, so no test reaches a real service by accident; `http: Http.real()` sends them for real and still records them. A pattern is `"host/path"`, with `*` for any run of characters and an optional method.

```ts
const app =
	yield *
	testApp(Shops, {
		http: Http.fake({
			"POST api.stripe.com/v1/charges": Http.json({ id: "ch_1" }),
			"api.example.com/*": Http.status(503),
		}),
	});
app.http.assertSent((request) => request.url.pathname === "/v1/charges");
```

`Http.json`, `Http.text` and `Http.status` make answers; a function of the request makes one per request. Without `http`, requests go to the network.

## Env and services

A test reads no env variable from the machine: `infra/env.ts`'s Resources get their defaults, and `env` sets the rest.

```ts
const app = yield* testApp(Shops, { env: { ADMIN_EMAIL: "ops@example.com" } });
```

`services` is a Layer over the entry's own: a stand-in for one of its services, e.g. an API client that talks to the network.

```ts
const app = yield* testApp(Shops, { services: Layer.succeed(Payments, fakePayments) });
```

## Without an App

Code in `lib/` that uses no service needs no App: test it as a plain function, with `it` from Vitest. Code that uses a Capability can take the memory Platform's ones directly: `memoryCapabilities` from `spacefn/testing` is `Kv`, `Blob`, `Queue`, `Bus`, `RateLimiter` and `Mail` in memory.

Time-based code (TTLs, rate-limit windows, schedules) follows Effect's `Clock`, and `it.effect` runs on a `TestClock`: `TestClock.adjust("2 minutes")` moves it.
