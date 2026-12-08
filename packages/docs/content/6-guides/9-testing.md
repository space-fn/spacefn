---
icon: test-pipe
---

# Testing

Tests let you change code without fear: they check that adding a todo still works after you refactor it. spacefn makes them fast and real at once, booting your actual App with in-memory services.

Tests sit next to the code they test, as `*.test.ts`: a feature's in its `modules/<feature>/` folder, shared code's in `lib/`. `npm test` runs every one in `app/`, `modules/` and `lib/` with Vitest, through `configs/vitest.ts`, which merges `configs/vite.ts` so the spacefn plugin runs too. They run in Node, in memory: no Worker, no Docker, no database server.

```bash
npm test
```

A test boots an App the way it runs. `testApp(Web)` takes the App from `infra/app.ts` and loads its `entry.ts`, with every service it lists, on the **memory Platform**: under Vitest, the plugin makes `spacefn/platform` give Kv, Blob, Queue, Bus, RateLimiter and Mail in memory, and a fresh in-memory SQLite database for each of the App's databases, with every migration applied. Tests are Effects, so they use `it.effect` from `@effect/vitest`. In a Stack of several Apps, Vitest needs no `--app`: each test boots the App it names, so `testApp(Admin)` loads `app/admin/entry.ts`.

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
| `app.notifications.sent(N?)`    | The Notifications sent or queued so far, with their `to` and `deliveries`    |
| `app.jobs.dispatched(Job?)`     | The Jobs dispatched so far, with their payload and how their run ended       |
| `app.events.dispatched(Event?)` | The Events dispatched so far                                                 |

### Queries and Commands

`app.rpc` sends the call the page's button would, through the same RPC endpoint, and decodes the answer: an `Exit` with the success value or a declared error. A Command checks its payload first, as the browser does, so a bad one ends in `FieldErrors`:

```ts [modules/todos/todos.test.ts]
import { Cause, Exit } from "effect";
import { FieldErrors } from "spacefn/ui";

const exit = yield* app.rpc(AddTodo, { title: "Ship" });
expect(exit).toEqual(Exit.succeed(1));

const empty = yield* app.rpc(AddTodo, { title: "" });
expect(Exit.isFailure(empty) && Cause.squash(empty.cause)).toBeInstanceOf(FieldErrors);
```

A defect, a refused `access` included, is a `Die` in the `Exit`, as the page sees it.

### Signed in

`app.actingAs(user)` gives the same App, sharing its database, where every `fetch` and `rpc` is made as `user`: `Auth.user` and an `access` rule see them. The App itself stays signed out.

To test signing in itself, call the Commands: like a browser, the App keeps the cookies its responses set and sends them back, so after `app.rpc(SignIn, ...)` the next calls are the user's, until `app.rpc(SignOut)` expires the cookie. `make:auth`'s `modules/users/users.test.ts` does this.

The App keeps each cookie's name and value, and drops one that has expired (`Max-Age=0`, or an `Expires` in the past). It does not follow `Path`, `Domain` or `Secure`: every cookie goes back on every request, also over the test's plain `http://`. So a test can't show that a cookie is scoped to a path or left off an insecure request. Assert on the `set-cookie` header of the response for that.

```ts
const user = yield* app.run(UserFactory.create());
const missing = yield* app.actingAs(user).rpc(RenameTodo, { id: 99, title: "Ship" });
expect(Exit.isFailure(missing) && Cause.squash(missing.cause)).toBeInstanceOf(NotFound);
```

### Policies and Roles

A [Policy](./8-auth.md#authorization) is plain code, so test its rules with `allows`, without HTTP. Give a user Roles by creating them with the column set, as any other field:

```ts
const ada = yield* app.run(UserFactory.create());
const admin = yield* app.run(UserFactory.create({ roles: ["admin"] }));
const post = yield* app.run(PostFactory.create({ authorId: ada.id, published: false }));

expect(yield* PostPolicy.allows("update", post, { user: ada })).toBe(true);
expect(yield* PostPolicy.allows("delete", post, { user: admin })).toBe(true); // `before`
```

To see the Policy refuse a route, call it as a user it denies: `app.actingAs(user)` takes the user row, Roles included.

```ts
const bob = yield* app.run(UserFactory.create());
const refused = yield* app.actingAs(bob).rpc(RenamePost, { id: post.id, title: "Mine" });
expect(Exit.isFailure(refused) && Cause.squash(refused.cause)).toBeInstanceOf(Forbidden);
```

### Factories and a module's code

`app.run` runs an Effect with the App's services, so a [factory](./5-database.md#factories) makes rows in the test's database, and a module's function runs without HTTP:

```ts
const app = yield* testApp(Web);
const user = yield* app.run(UserFactory.create());
yield* app.run(TodoFactory.createMany(3, { userId: user.id }));
expect(yield* app.run(Todos.openCount(user.id))).toBe(3);
```

## Mail, Jobs and Events

`testApp` puts fakes over the entry's services. Each records what the App does, for the test to assert on:

- **Mail** goes to `MailDriver.memory`: nothing is sent. `app.mail.sent(DueMail)` lists each message, rendered, with its `to`, `subject` and `html`.
- **Jobs** run inline: `dispatch` runs the Job at once, once, in the fiber that dispatched it, so a Command's test sees what its Jobs did. `app.jobs.dispatched(CompleteTodo)` lists each, with its `outcome` (`"done"`, or `"failed"` when its run failed). `testApp(Web, { jobs: "record" })` only records them.

Inline is not how a queue runs a Job: a `delay` is ignored, a Job that fails is not tried again (no `tries`, no `backoff`), and it runs inside the dispatcher's transaction, where a deployed Job runs later and on its own. Test what a Job does on failure by running it yourself, and use `jobs: "record"` when the code after `dispatch` must not see the Job's work.

- **Notifications** are recorded as they are sent or queued: `app.notifications.sent(TodoDue)` lists each, with its `to` and the `deliveries` picked. A queued one then runs its Job like any other.
- **Events** run their listeners, from the entry's `listen`, as in the app; `app.events.dispatched(TodoCompleted)` lists each.

```ts
const user = yield* app.run(UserFactory.create());
const today = new Date().toISOString().slice(0, 10);
const todo = yield* app.run(TodoFactory.create({ userId: user.id, title: "Ship", dueOn: today }));
yield* app.run(SendDueMail.dispatch({ todo }));
expect(app.jobs.dispatched(SendDueMail)).toMatchObject([{ outcome: "done" }]);
expect(app.mail.sent(DueMail)).toMatchObject([{ subject: "Due today: Ship" }]);
```

## The network

`testApp(App, { http: Http.fake({...}) })` answers the App's outgoing requests: the first pattern that matches answers, and a request none matches fails the test. Without `http`, every outgoing request fails the test, so no test reaches a real service by accident, or gets slow and flaky; `http: Http.real()` sends them for real and still records them. A pattern is `"host/path"`, with `*` for any run of characters and an optional method.

The todo app posts to Slack, and reads public holidays from a calendar service:

```ts [modules/todos/notify.test.ts]
import { Http } from "spacefn";
import { testApp } from "spacefn/testing";

const app = yield* testApp(Web, {
	env: { SLACK_WEBHOOK_URL: "https://hooks.slack.com/services/T0/B0/x" },
	http: Http.fake({
		"POST hooks.slack.com/services/*": Http.text("ok"),
		"date.nager.at/*": Http.status(503),
	}),
});
// ... complete a todo ...
app.http.assertSent((request) => request.url.hostname === "hooks.slack.com");
```

`Http.json`, `Http.text` and `Http.status` make answers; a function of the request makes one per request.

## Env and services

A test reads no env variable from the machine: `infra/env.ts`'s Resources get their defaults, and `env` sets the rest.

```ts
const app = yield* testApp(Web, { env: { SLACK_WEBHOOK_URL: "https://hooks.slack.com/services/T0/B0/x" } });
```

`services` is a Layer over the entry's own: a stand-in for one of its services, e.g. an API client that talks to the network.

Here the [`Slack` service](6-services.md#your-own-services) is swapped for one that only remembers what it would post:

```ts
const posted: string[] = [];
const app = yield* testApp(Web, {
	services: Layer.succeed(Slack)({ post: (text) => Effect.sync(() => posted.push(text)) }),
});
```

## Without an App

Code in `lib/` that uses no service needs no App: test it as a plain function, with `it` from Vitest. Code that uses a Capability can take the memory Platform's ones directly: `memoryCapabilities` from `spacefn/testing` is `Kv`, `Blob`, `Queue`, `Bus`, `RateLimiter` and `Mail` in memory.

Time-based code (TTLs, rate-limit windows, schedules) follows Effect's `Clock`, and `it.effect` runs on a `TestClock`: `TestClock.adjust("2 minutes")` moves it.

A test App follows it too: its requests, RPC calls and `app.run` all use the test's clock. A two-factor code made in the test is checked by the handler at the same time, and moving the clock moves the App's:

```ts
const code = yield* Totp.code(secret);
expect(Exit.isSuccess(yield* app.rpc(ConfirmTwoFactor, { code }))).toBe(true);
yield* TestClock.adjust("31 days"); // past a session's 30 days: signed out
```

Under `it.effect`, a handler that sleeps (a retry's backoff, say) waits for `TestClock.adjust` as test code does. Use `it.live` for a test that should run on the real clock.

## In a browser

Tests that drive a real browser, with Playwright, run against `space dev`. A page with a [live Query](./3-pages.md#live-queries) keeps a stream open for its updates, so Playwright's `waitForLoadState("networkidle")` never settles on it. Wait for what the page shows instead:

```ts
await page.goto("/issues");
await expect(page.getByRole("heading", { name: "Issues" })).toBeVisible();
```
