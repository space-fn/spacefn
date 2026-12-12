---
title: durable-objects/
icon: cube
---

# app/durable-objects/

A [Durable Object](https://developers.cloudflare.com/durable-objects/) is a small server with its own storage, that Cloudflare runs once per name. Use one when many requests must meet in one place: a shared todo list that several people edit, a chat room, a game. This folder is for your own, and it works on Cloudflare only.

Each file's default export is a Durable Object class. The file name gives the class its name and the Worker its binding:

```txt
app/durable-objects/
├── todo-room.ts       class TodoRoom, binding DO_TODO_ROOM
└── counter.ts         class Counter, binding DO_COUNTER
```

spacefn exports each class from the Worker, and the Cloudflare Platform creates and binds it. You don't write a `wrangler.toml`.

- Only files directly in the folder count. Their names are lowercase letters, digits and `-`, starting with a letter; anything else is `NAME_INVALID`.
- On Bun, a file here stops `space gen` with `PLATFORM_UNSUPPORTED`. Use a database row and a queue there instead.
- Their types come from Cloudflare: add `@cloudflare/workers-types` to the app's dev dependencies, and to `types` in `configs/tsconfig.json`.

## An object with its own database

Each shared todo list here is one object, with its own SQLite database. The database is declared like any other, with the `durable-object` driver, and listed in the App's `uses`:

```ts [config/db.ts]
import { Database } from "spacefn";

export const Main = Database.make("main");
// Each TodoRoom has its own copy, made from database/room/.
export const Room = Database.make("room", { driver: "durable-object" });
```

Its migrations and queries sit in `database/room/`, as for every database:

```sql [database/room/queries/add-item.sql]
-- @param title string
INSERT INTO items (title) VALUES (:title);
```

```sql [database/room/queries/items.sql]
SELECT id, title FROM items ORDER BY id;
```

The object opens it in its constructor with `durableObjectSql(ctx.storage)`. The pending migrations run then, the first time each object starts:

```ts [app/durable-objects/todo-room.ts]
import { DurableObject } from "cloudflare:workers";
import { Effect, ManagedRuntime } from "effect";
import { durableObjectSql } from "spacefn/cloudflare/runtime";

import { Room } from "#config/db.ts";

/** One shared todo list. Each list is its own object, with its own SQLite database. */
export default class TodoRoom extends DurableObject<unknown> {
	readonly #runtime;

	constructor(ctx: DurableObjectState, env: unknown) {
		super(ctx, env);
		// Opens this object's database/room/ and runs its pending migrations.
		this.#runtime = ManagedRuntime.make(Room.layer(durableObjectSql(ctx.storage)));
	}

	override async fetch(request: Request) {
		const runtime = this.#runtime;
		return runtime.runPromise(
			Effect.gen(function* () {
				if (request.method === "POST") {
					const { title } = (yield* Effect.promise(() => request.json())) as { title: string };
					yield* Room.addItem({ title });
				}
				return Response.json(yield* Room.items());
			}),
		);
	}
}
```

An object runs outside spacefn's request handling, so it doesn't get the entry's services. It builds what it needs, here the database, with a runtime of its own.

### Reading env vars

`Env` Resources read the Worker's vars and secrets through Effect's config. An object gives them to its runtime with `configProvider(env)`, the same provider spacefn uses for the Worker:

```ts [app/durable-objects/todo-room.ts]
import { DurableObject } from "cloudflare:workers";
import { ConfigProvider, Layer, ManagedRuntime } from "effect";
import { configProvider, durableObjectSql, type WorkerEnv } from "spacefn/cloudflare/runtime";

import { Room } from "#config/db.ts";
import { Greeting } from "#config/env.ts";

export default class TodoRoom extends DurableObject<WorkerEnv> {
	readonly #runtime;

	constructor(ctx: DurableObjectState, env: WorkerEnv) {
		super(ctx, env);
		this.#runtime = ManagedRuntime.make(
			Layer.mergeAll(Room.layer(durableObjectSql(ctx.storage)), Greeting.layer).pipe(
				Layer.provide(ConfigProvider.layer(configProvider(env))),
			),
		);
	}
}
```

## Reaching it

Your code reaches an object through its binding. `CloudflareEnv` gives the Worker's bindings, including the ones spacefn doesn't wrap:

```ts [modules/rooms/rooms.ts]
import { Effect } from "effect";
import { CloudflareEnv } from "spacefn/cloudflare/runtime";

/** Adds a todo to the shared list `room`, and answers the list's todos. */
export const addToRoom = (room: string, title: string) =>
	Effect.gen(function* () {
		const env = yield* CloudflareEnv;
		const rooms = env.DO_TODO_ROOM as DurableObjectNamespace;
		// The same name always reaches the same object, wherever the request comes from.
		const stub = rooms.get(rooms.idFromName(room));
		return yield* Effect.promise(() =>
			stub
				.fetch("https://room/", { method: "POST", body: JSON.stringify({ title }) })
				.then((response) => response.json()),
		);
	});
```

An Endpoint or a Command then calls `addToRoom(...)` like any function of the feature.

## A WebSocket per room

For live editing, Cloudflare's advice is an object per room that holds the room's state and accepts its WebSockets with the [hibernation API](https://developers.cloudflare.com/durable-objects/best-practices/websockets/). An Endpoint checks who may join, then hands the upgrade to the room with `forward`. The Endpoint's answer is otherwise rebuilt, and the object's socket would be lost on the way:

```ts [app/routes/rooms/[room]/live.ts]
import { Effect, Schema } from "effect";
import { HttpServerRequest } from "effect/http";
import { Endpoint } from "spacefn";
import { CloudflareEnv, forward } from "spacefn/cloudflare/runtime";

const params = { room: Schema.String };

export default Endpoint.get({ access: "authenticated", params }).handle(({ params }) =>
	Effect.gen(function* () {
		const request = yield* HttpServerRequest.HttpServerRequest;
		const rooms = (yield* CloudflareEnv).DO_TODO_ROOM as DurableObjectNamespace;
		const stub = rooms.get(rooms.idFromName(params.room));
		const upgrade = yield* HttpServerRequest.toWeb(request);
		return forward(yield* Effect.promise(() => stub.fetch(upgrade)));
	}),
);
```

The object answers the upgrade as Cloudflare shows, with `ctx.acceptWebSocket(server)` and a `101` holding the client's end. `forward` answers any web `Response` as it is, so it also fits a stream or a file the object sends.

spacefn's own `Bus` and `RateLimitStore` are Durable Objects too, `SpaceBus` and `SpaceRateLimiter`. The Cloudflare Platform binds them beside yours, as `SPACE_BUS` and `SPACE_RATE_LIMITER`.

Read more in [Database](../6-guides/5-database.md#drivers) and [Cloudflare](1-deploy.md).
