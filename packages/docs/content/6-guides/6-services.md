---
icon: server
---

# Services

spacefn gives every app five services for the things most apps need: small values, files, background work, live updates and rate limits. Why use them instead of a cloud's own SDK? Your code stays the same on every Platform, and tests get fast in-memory versions for free.

What backs them depends on where the app runs.

| Service     | What it's for                         | Bun                                      | Cloudflare                 |
| ----------- | ------------------------------------- | ---------------------------------------- | -------------------------- |
| `Kv`        | small values, with an optional expiry | Redis                                    | Workers KV                 |
| `Bucket`    | files and uploads                     | object storage, or `.space/data/buckets` | R2                         |
| `Queue`     | background jobs                       | Redis, and Postgres for the failed ones  | Cloudflare Queues          |
| `Bus`       | change notices to live pages          | Redis pub/sub                            | a Durable Object per topic |
| `RateLimit` | counting hits per key                 | Redis                                    | a Durable Object per key   |
| `Lock`      | one holder at a time per key          | Redis                                    | a Durable Object per key   |

More are built on them: typed [`Cache`](#cache) entries and [Features](#features) on `Kv`, an [`Http`](#http) client and [encryption](#encryption). Email has its own service, `Mail`; see [Mail](7-jobs.md#mail).

On Cloudflare, the Platform creates the KV namespace behind `Kv` for every App, and an R2 bucket for each `Bucket` it uses (R2 must be enabled on the account).

On Bun, the web server, the Jobs and the schedule can run in separate processes, so these services keep their data in Redis at `REDIS_URL`, which they share. Without it, as locally, they keep it in memory and everything runs in one process. Buckets are object storage at `AWS_BUCKET`, or folders without it. See [Laravel Cloud](../5-deployment/1-laravel-cloud.md#what-to-attach).

## Kv

`Kv` keeps small values. Declare each once with `Kv.make`: its name, the Schema of its value, and a `key` Schema for one value per key. The todo app remembers which filter each user last picked:

```ts
const LastFilter = Kv.make("todos:filter", {
	key: Schema.Number,
	value: Schema.Literals(["all", "open", "done"]),
});

yield* LastFilter.set(user.id, "open", { ttl: "30 days" });
const filter = yield* LastFilter.get(user.id); // Option<"all" | "open" | "done">
yield* LastFilter.delete(user.id);
```

Values are stored as JSON through their Schema, so dates and the like come back as they went in. One that no longer decodes, because its Schema changed, fails `get` with a `KvError`.

Workers KV is eventually consistent and keeps a value for at least 60 seconds, so shorter TTLs are raised to 60 there. Don't use it for counters; that's what `RateLimit` is for.

A `ttl` has to be above zero and finite, or `set` fails with a `KvError`: leave it out for a value that never expires, and `delete` one that should go now.

The stores have their own limits, so keep keys and values small enough for the tightest one you deploy to:

| Platform   | Key                                   | Value    |
| ---------- | ------------------------------------- | -------- |
| Cloudflare | 512 bytes, not empty, not `.` or `..` | 25 MB    |
| Bun        | no limit                              | no limit |

## Buckets

A **bucket** keeps files. Declare one in `config/storage.ts`; in a Cloudflare Stack, only the Apps listing it in `uses` can reach it, so a second bucket keeps users' files apart from an admin App, say:

```ts [config/storage.ts]
import { Bucket } from "spacefn";

export const Attachments = Bucket.make("attachments");
```

The todo app stores each attachment under its todo:

```ts [modules/todos/attachments.ts]
import { Effect } from "effect";
import { Upload } from "spacefn";

import { Attachments } from "#config/storage.ts";

export const attach = (todoId: number, upload: File) =>
	Effect.gen(function* () {
		// The file's `name` is the uploader's own text (`../../x`, a line break), so clean it for the key.
		const key = `${todoId}/${Upload.safeName(upload)}`;
		const bytes = new Uint8Array(yield* Effect.promise(() => upload.arrayBuffer()));
		yield* Attachments.put(key, bytes, { contentType: upload.type });
		return key;
	});
```

```ts
const file = yield* Attachments.get(key); // Option<Blob>: { key, body, size, contentType, uploadedAt }
const keys = yield* Attachments.list({ prefix: `${todoId}/`, limit: 100 });
yield* Attachments.delete(key);
```

A deploy makes it an R2 bucket on Cloudflare. On Bun it is under `<name>/` in the object storage at `AWS_BUCKET` (one Laravel Cloud bucket holds them all), or a folder, `.space/data/buckets/attachments`. In tests it's in memory.

`list` returns keys in key order, and without a `limit` it returns every key under the prefix, so give one when the prefix can grow. An empty key is refused, and so is one ending in `.html` on Bun, since Laravel Cloud deletes those. Keep keys apart by more than their case: on Bun the objects are files, and a file system that ignores case (macOS by default) holds `A.png` and `a.png` as one.

To send a stored object to a browser, return `Bucket.download(object)` from the handler. A file a user uploaded is theirs, not the App's, so it is a download by default, and it is never served as a page: HTML, SVG, XML and scripts go out as `application/octet-stream`, with `nosniff` and a sandbox policy.

```ts
const file = yield* Attachments.get(attachment.key);
if (Option.isNone(file)) return yield* new NotFound();
return Bucket.download(file.value, { filename: attachment.name, inline: true });
```

`inline: true` shows it in the page, and only for images, audio, video, PDF and plain text; anything else is still a download. Without `filename` the name is the last part of the key.

### Large files

`get` reads the whole object into memory, and `put` takes it whole. For a file too big for that, `open` gives a stream with its size, and `put` takes a stream with the `size` it adds up to:

```ts
const opened = yield* Attachments.open(key); // Option<{ stream, size, contentType, uploadedAt }>
if (Option.isNone(opened)) return yield* new NotFound();
return Bucket.download(opened.value); // streams it, with its Content-Length

yield* Attachments.put(key, Stream.fromReadableStream({ evaluate: () => file.stream(), onError }), {
	size: file.size,
	contentType: file.type,
});
```

The size is needed up front: R2 takes a stream only with its length. A stream that ends short of `size`, or runs past it, fails the `put` with a `BlobError`, and the object that was there stays as it was.

### Public URLs

For files anyone may read, such as avatars, attach a public bucket on Laravel Cloud: it sets `AWS_URL`. `url` gives the object's address there, and the browser fetches it from the store, not the App:

```ts
const src = yield* Avatars.url(`${user.id}.png`);
// "https://<your bucket's URL>/avatars/42.png"
```

Without `AWS_URL` it fails with a `BlobError`. For a private file, use a signed URL.

### Signed URLs

A **signed URL** lets a browser fetch one object without a session, until it expires. Put it in an `<img src>`, an email, or a page shown to someone signed out:

```ts
const url = yield* Attachments.signedUrl(key, { expiresIn: "15 minutes" });
// "/_space/blob/attachments/invoices%2F42.pdf?exp=1765180800&sig=…"
```

It's the App's own path, relative to its origin, signed with `APP_KEY`; a link signed with a key in `APP_PREVIOUS_KEYS` still works after a rotation. The App serves it the way `Bucket.download` would, so add `inline: true` to show it in the page. Changing the key, the expiry or the bucket in the link makes it a 403, and the App serves only the buckets it lists in `uses`. The App streams the object.

### Direct uploads

A **direct upload** goes from the browser straight to the store, so a big file never passes through the App (a Worker can only take so much of a request body). Make the bucket with `directUploads`:

```ts [config/storage.ts]
export const Videos = Bucket.make("videos", { directUploads: true });
```

Then sign an upload for the file the browser says it will send, and give the browser the result:

```ts
const upload = yield* Videos.presignUpload(`clips/${clip.id}.mp4`, {
	contentType: "video/mp4",
	size: 48_211_002,
}); // { url, headers }, for 15 minutes unless you pass expiresIn
```

```ts
await fetch(upload.url, { method: "PUT", headers: upload.headers, body: file });
```

The type and the size are signed into the URL, so the store refuses any other file than the one you agreed to, and the key is yours to choose: check the size before signing, and save the key once the browser says it's done. `presignUpload` exists only on a bucket made with `directUploads`; on any other it's a type error.

| Platform   | Where the PUT goes                                            | What the deploy adds                                     |
| ---------- | ------------------------------------------------------------- | -------------------------------------------------------- |
| Cloudflare | R2's S3 endpoint                                              | a CORS rule for PUT, and an R2 API token for this bucket |
| Bun        | the App, `/_space/blob/<bucket>/<key>`, signed with `APP_KEY` | nothing: the App writes the stream to disk               |

The CORS rule lets a PUT come from any origin: each URL is signed for one key, type and size, so the origin adds nothing to check. On Cloudflare the token reaches the Worker as `BUCKET_<NAME>_S3`, so don't give a variable that name.

### Attachments

To keep a file on a Model, make it an **Attachment**: a column that holds its key, name, size and type, written, checked and deleted with the row, with smaller Variants of an image made on first request. See [Attachments](5-database.md#attachments) in the database guide.

## Cache

`Cache.make` declares a typed cache on `Kv`: its name, the Schema of its value, how long an entry is kept, and a `key` Schema for one entry per value. Use it for a value that's slow to work out and read often, such as the open-todo count in the header of every page:

```ts [modules/todos/stats.ts]
import { Effect, Schema } from "effect";
import { Cache, Model } from "spacefn";

import { Todo } from "./models.ts";

const OpenCount = Cache.make("open-todos", {
	key: Schema.Number,
	value: Schema.Number,
	ttl: "10 minutes",
});

export const openCount = (userId: number) =>
	OpenCount.remember(
		userId,
		Todo.query()
			.where(Model.and(Todo.userId.eq(userId), Todo.done.eq(false)))
			.count(),
	);

// Completing a todo changes the count, so it drops the cached one.
export const complete = (todo: Todo) =>
	Effect.gen(function* () {
		const done = yield* todo.update({ done: true });
		yield* OpenCount.delete(todo.userId);
		return done;
	});
```

`remember(key, effect)` returns the cached value, else runs `effect` and caches its result. `get(key)`, `put(key, value)` and `delete(key)` do one step each. Without `key` there is one entry for the name, and the methods take no key: `ShopList.remember(effect)`, `ShopList.delete()`. The value is stored as JSON through its Schema, so dates and Options come back as they went in. A Kv failure, or an entry that no longer decodes because its Schema changed, reads as a miss: the cache never fails a read. The Kv key is `cache:<name>`, or `cache:<name>:<key>` with the key in its JSON form.

Requests that miss the same entry together share one run of `effect`: the others wait for it (up to 10 seconds) and read its result. That holds inside one isolate or process, so an expired entry costs one run per instance, not one per request.

Every Platform keeps Kv across restarts, so a cache entry does too: Redis on Bun, Workers KV on Cloudflare. In memory, without `REDIS_URL`, it lasts as long as the process.

For effect's `PersistedCache`, with an in-memory cache in front and concurrent lookups of a key run once, add `Cache.persistence` to the entry's `services`: it backs `effect/persistence` with the same Kv.

```ts [app/entry.ts]
services: [platform(manifest), resources(manifest), Cache.persistence, ...],
```

```ts [modules/todos/holidays.ts]
import { Effect, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { Persistable, PersistedCache } from "effect/persistence";

const Days = Schema.Array(Schema.Struct({ date: Schema.String, name: Schema.String }));

// The public holidays of a country, so a due date can warn when it falls on one.
class Holidays extends Persistable.Class<{ payload: { country: string } }>()("Holidays", {
	primaryKey: ({ country }) => country,
	success: Days,
}) {}

export const holidays = PersistedCache.make(
	({ country }: Holidays) =>
		HttpClient.get(`https://date.nager.at/api/v3/NextPublicHolidays/${country}`).pipe(
			Effect.flatMap(HttpClientResponse.schemaBodyJson(Days)),
			Effect.orDie,
		),
	{ storeId: "holidays", timeToLive: () => "1 day" },
);
```

Kv lists no keys, so the store can't be cleared at once; `invalidate` each key instead.

## Http

`Http.client` is the Platform's `HttpClient` with the safety settings a call to another service needs. It adds a circuit breaker per host when asked: after `failures` failed calls in a row, the host's calls fail at once, without a request, until `reset` has passed and one call probes it.

```ts
const client = yield* Http.client({ breaker: { failures: 5, reset: "30 seconds" } });
const response = yield* client.get("https://api.stripe.com/v1/charges");
```

A call waits 30 seconds for the response's headers, then fails with a transport error; `timeout` changes that (`Http.client({ timeout: "5 seconds" })`), and `timeout: false` waits for as long as the Platform does. A timeout counts as a failure for the breaker.

`Http.client({ retries: 2 })` sends a request again after a 408, 429 or 5xx answer, a timeout or a network error, waiting 250 ms and then twice as long each time. It is off by default: a retry sends twice what the server did act on, so turn it on for calls that are safe to repeat, or that carry an idempotency key.

The client does not check where a request goes or how large the answer is. When the URL comes from a user (a webhook, an avatar to fetch), check it yourself before the call: `https` only, a host from your own list where you can, and never an address inside your network (`localhost`, `10.*`, `169.254.169.254`). A redirect is followed as the runtime follows it, so a checked URL can still lead elsewhere. Read such an answer as a stream, and stop at the size you allow. A breaker keeps one circuit and one metric series per host, in the process or isolate, so don't put hosts that users choose through a client with one.

Each breaker's state is the `http.breaker.state` gauge, with a `host` attribute: 0 closed, 1 half-open, 2 open. Tests fake the network with `Http.fake`; see [Testing](9-testing.md#the-network).

## Features

A Feature is a named switch, decided once per scope (a user, a team) and stored on Kv. Server code checks it where the new path starts.

Why? To ship a change to some users first, and turn it off without a deploy if it goes wrong. The todo app tries smart lists on its own team before everyone:

```ts [modules/todos/features.ts]
import { Feature } from "spacefn";

import { User } from "#modules/users/models.ts";

export const SmartLists = Feature.make("smart-lists", {
	per: User,
	resolve: (user) => user.email.endsWith("@example.com"),
});
```

```ts
if (yield* SmartLists.active(user)) return yield* smartLists(user);
```

`per` names what it is decided per, here each `User`. `resolve` decides a scope the first time it is checked, and the answer is stored, so it stays decided; without `resolve` a Feature is off. A scope's key is its `id`, or `key: (scope) => ...`. `SmartLists.activate(user)` and `SmartLists.deactivate(user)` set it for one scope, and without a scope for everyone, which overrides every scope's value; `SmartLists.delete(user)` drops a stored value so `resolve` decides again. A Feature that follows your data, such as a plan gate, takes `remember: false`: `resolve` then decides on every request and nothing it says is stored, while `activate` and `deactivate` still are, and win. From a terminal: `space feature:activate smart-lists`, `--for <key>` for one scope.

A request gets one answer per Feature and scope however often it asks, so a switch flipped halfway doesn't split it. When Kv can't be reached, `active` logs a warning and answers with `resolve`, without storing it: a check doesn't fail the request. Every decided scope keeps its value until `delete`; Kv lists no keys, so there is no purge of a whole Feature. To retire one, remove the checks and the Feature, and name the next one differently. On Cloudflare a change takes up to a minute to reach every location.

## Encryption

`Crypt` encrypts with the App's key, `APP_KEY` (AES-256-GCM). Use it for what would hurt if the database leaked, such as a user's private notes. A Model field of `Crypt.encrypted(schema)` is stored encrypted and read back decrypted, so handlers and the browser see the value:

```ts [modules/todos/models.ts]
export class Todo extends Model.Class<Todo>("Todo")(
	{ id: Model.Id, title: Schema.String, notes: Crypt.encrypted(Schema.String, "todos.notes") },
	{ table: "todos", db: MainDb },
) {}
```

The second argument binds the stored text to its column: `"todos.notes"` decrypts nowhere else, so someone who can write the database can't copy one encrypted column into another. Choose it when you add the field, since values stored without it no longer decrypt.

A secret the server reads but never sends, such as a two-factor secret, also takes `sensitive: true`. Like `Model.Sensitive`, that keeps the field out of the Model's JSON, so it can't reach the browser:

```ts
secret: Crypt.encrypted(Schema.String, { context: "two_factors.secret", sensitive: true }),
```

```ts [config/env.ts]
export const AppKey = Crypt.Key;
export const AppPreviousKeys = Crypt.PreviousKeys;
```

Export both from `config/`. `space key:generate` writes a new `APP_KEY` to `.env`; `--rotate` moves the old one to `APP_PREVIOUS_KEYS`, which still decrypts what it encrypted. It writes `.env` only (a new one readable by you alone): set the same two values as secrets where the App deploys, or the deployed App can't read what the local one wrote. Every key in `APP_PREVIOUS_KEYS` must be a key: one that isn't stops `Crypt`, with an error that says which. An encrypted field can't be searched, since equal values encrypt differently. `Crypt.encrypt` and `Crypt.decrypt` cover other values. `testApp` gives each test App a fresh key unless `env` sets one.

## Queue

```ts
yield* CompleteTodo.dispatch({ todo }, { delay: "5 minutes" });
```

A queue is a Resource, `export const Todos = Queue.make("todos")` in `config/queues.ts`. Jobs run on it: an App dispatches to it, and runs its Jobs when its entry lists them in `jobs`. See [Jobs, Events and the schedule](7-jobs.md).

## Bus

Declare a topic once with `Bus.make`: its name and the Schema of its messages, which go out as JSON through it.

```ts
const TodosChanged = Bus.make("todos", { message: Schema.Literal("changed") });

yield* TodosChanged.publish("changed");
const messages = yield* TodosChanged.subscribe; // Stream<"changed">, while the scope lives
```

Every subscriber gets the message; nothing is stored, so only those subscribed right now see it. A message that doesn't decode is logged and skipped. Datastar pages watch topics through `Datastar.watch` (see [Pages](3-pages.md#live-updates)), and Queries through `refreshOn` (see [Pages](3-pages.md#live-queries)), which watches Events. On Bun, subscribers in the same process get it at once and those in other processes within about a quarter of a second; a subscriber more than 1,024 messages behind on a topic loses the oldest.

## Rate limits

It stops someone guessing passwords, or one user flooding the app. Declare a rate limit once with `RateLimit.make`, by name, and count through the value. `hit` fails with `TooManyRequests` (a 429 with `Retry-After`) past the limit:

```ts
export const SignIn = RateLimit.make("sign-in", { key: Schema.String, limit: 5, window: "15 minutes" });

yield* SignIn.hit(email);
```

With `key`, there is one count per value; any Schema works, so `Schema.Struct({ email: Schema.String, network: Schema.String })` counts the two together. Without `key`, `hit()` counts the client: the signed-in user's id, else their `clientNetwork`, plus the route's path, so each route counts apart.

To limit every route in a folder, export `RateLimit.guard(...)` from its `_middleware.ts`:

```ts [app/routes/api/_middleware.ts]
import { RateLimit } from "spacefn";

export const Api = RateLimit.make("api", { limit: 60, window: "1 minute" });
export default RateLimit.guard(Api);
```

Each client gets 60 requests a minute on each route under `app/routes/api/`. In `app/routes/_middleware.ts`, which runs before a route is matched, the path is the URL's: `/users/1` and `/users/2` count apart. Queries and Commands share one path, so a limit for one of them goes in its handler.

Counts are fixed windows, and every process and instance agrees on them.

On Cloudflare each key is a Durable Object: a hit is a request to it with a storage read and write, and an alarm clears it when its window ends. That is what makes the count exact everywhere, and it is billed per hit, so a flood from many addresses costs as many objects. Put a Cloudflare WAF rate limiting rule in front for floods, and keep `RateLimit` for the limits that have to be exact (a login, a password reset). A window ends and the count starts again, so a burst across the boundary can pass up to twice the limit: set limits with that in mind. A window starts at the first hit. A `window` has to be above zero and finite, or `hit` dies.

`clientNetwork` is the key to count a client by: `clientAddress`, with an IPv6 address as its /64 (`2001:db8:1:2::/64`), since one IPv6 connection has that many addresses to send from. `clientAddress` is Cloudflare's `cf-connecting-ip`, else the connection's address. When the server doesn't know the address, both are `"unknown"`, so those requests share one count.

Behind your own reverse proxy that is the proxy's address, so every visitor would share one limit: set `trustProxy` in the entry to the number of proxies in front (`app(manifest, { trustProxy: 1 })`) and the address comes from that many entries from the end of `X-Forwarded-For`. Never set it higher than the proxies you run, or a client can pick its own address.

## Lock

A Lock lets one caller at a time do something: sync a shop, run a migration, send a digest. Declare it once with a name and how long a holder keeps it at most, and use it through the value:

```ts
export const ShopSync = Lock.make("shop-sync", { key: Schema.String, ttl: "10 minutes" });

yield* ShopSync.with(shopId, syncShop(shopId)); // LockTaken if a sync of this shop runs
yield* ShopSync.with(shopId, syncShop(shopId), { wait: "30 seconds" }); // or wait for it
```

`with` takes the Lock, runs the effect and frees it, however the effect ends. Without `wait` it fails at once with `LockTaken` when someone holds it; with `wait` it tries again, backing off from 25 ms to a second, until that much time has passed. Without `key` there is one Lock for the name; with it, one per value, typed by the Schema.

`acquire` and `release` do the same by hand. `acquire` gives `Some({ token })` to the new holder and `None` when it is held; `release` frees it only for that token, and does nothing for any other, so a caller whose Lock expired can't free the next holder's:

```ts
const lock = yield* ShopSync.acquire(shopId);
if (Option.isSome(lock)) {
	yield* syncShop(shopId);
	yield* ShopSync.release(shopId, lock.value.token);
}
```

`ttl` is required: a holder that crashes keeps the Lock until it passes, and then it is free. Pick one longer than the work takes; nothing extends it. The Lock is on one source of truth, never on `Kv`, which can lag: a Durable Object per key on Cloudflare, a key in Redis on Bun, and memory in tests.

## Your own services

A service of your own is an Effect `Context.Service` with a layer. Put it in `lib/` when every feature can use it, or in its feature's `modules/` folder. Why a service and not a plain function? A test can swap it for a fake, and the type says which code needs it.

Here the todo app posts to a Slack channel, over the `HttpClient` that `platform(manifest)` gives. The webhook URL is `Env.secret("SLACK_WEBHOOK_URL")` in `config/env.ts`:

```ts [lib/slack.ts]
import { Context, Effect, Layer, Redacted } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import { SlackWebhook } from "#config/env.ts";

export class Slack extends Context.Service<
	Slack,
	{ readonly post: (text: string) => Effect.Effect<void, unknown> }
>()("app/Slack") {
	static readonly layer = Layer.effect(
		Slack,
		Effect.gen(function* () {
			const url = yield* SlackWebhook;
			const http = yield* HttpClient.HttpClient;
			return {
				post: (text) =>
					HttpClientRequest.post(Redacted.value(url)).pipe(
						HttpClientRequest.bodyJsonUnsafe({ text }),
						http.execute,
						Effect.asVoid,
					),
			};
		}),
	);

	static readonly post = (text: string) => Slack.use((slack) => slack.post(text));
}
```

The static `post` lets code call `Slack.post("Ada finished Write docs")`, as spacefn's own services are called. In a test, provide `Layer.succeed(Slack)({ post: ... })` instead.

List the layer in the entry's `services`, after spacefn's. It can use the App's Resources and the services above, and everything in the app can use it:

```ts [app/entry.ts]
import { Slack } from "#lib/slack.ts";

export default app(manifest, {
	services: [platform(manifest), resources(manifest), telemetry(manifest), Slack.layer],
});
```

See [The entry](1-entry.md).

On Cloudflare, `CloudflareEnv` from `spacefn/cloudflare/runtime` gives bindings spacefn doesn't wrap, such as your Durable Objects (`DO_CHAT_ROOM` for `app/durable-objects/chat-room.ts`).
