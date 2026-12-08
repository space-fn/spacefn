---
icon: broadcast
---

# Realtime

A page can show what changes while someone looks at it. spacefn has three ways:

- a **live Query** runs again each time one of its Events fires, and streams the new result to the page ([Pages](3-pages.md#live-queries));
- a **Channel** carries typed messages that server code broadcasts to everyone subscribed;
- a **Presence** Channel also tells its subscribers who else is subscribed.

Reach for a live Query first: the page shows the Query's result, so there's nothing to merge. Use a Channel when the message is the point (a toast that a teammate finished a todo, a cursor that moves) or when a client that isn't a spacefn Page listens.

The examples follow the todo app: everyone looking at a list sees a todo finish, and sees who else has the list open.

## Channels

A Channel is declared in a module's `api.ts`, beside its Queries and Commands, so the server serves it and the browser can subscribe to it:

```ts [modules/todos/api.ts]
import { Schema } from "effect";
import { Channel } from "spacefn/ui";

export const ListUpdate = Schema.Union([
	Schema.TaggedStruct("TodoDone", { id: Schema.Number, by: Schema.String }),
	Schema.TaggedStruct("TodoAdded", { id: Schema.Number, title: Schema.String }),
]);

export const ListChannel = Channel.make("lists/:id", {
	messages: ListUpdate,
	access: { authenticated: ListPolicy.can("view", ({ params }) => List.find(Number(params.id))) },
});
```

- **The path** names the Channel and its params. `"lists/:id"` has one param, `id`, a string. Subscribers to `{ id: "7" }` get what's broadcast to `{ id: "7" }`, and nothing broadcast to other lists.
- **`messages`** is a Schema, usually a union of tagged structs. Each message's `_tag` is what the client switches on.
- **`access`** is the same Access as a Query's or a Page's, Policies included: `"anyone"`, `"authenticated"` or a Check, which gets the params as `payload` and `params`. It's checked once, when someone subscribes; a user who loses access keeps the stream until it closes. `"anyone"` makes a Channel public.

### Broadcast

Any server code sends with `broadcast`: a Command's handler, a Job, an Event's listener.

```ts [modules/todos/todos.ts]
export const complete = (user: User, todo: Todo) =>
	Effect.gen(function* () {
		yield* todo.update({ done: true });
		yield* ListChannel.broadcast(
			{ id: String(todo.listId) },
			{ _tag: "TodoDone", id: todo.id, by: user.name },
		);
	});
```

`broadcast` goes through the [Bus](6-services.md#bus), so it reaches subscribers on every instance: the Bus's Durable Object on Cloudflare, and the state database on Node, where several processes fan out without Redis. Nothing is stored. Whoever isn't connected at that moment misses the message, and a client that reconnects gets `Reconnected` (below) and fetches again what it shows.

## Transports

`transport` says how a Channel reaches its clients:

| Transport             | What it is                                                    | Use it for                                                                      |
| --------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `"rpc"` (the default) | A stream over the RPC connection that live Queries use        | Effect UI Pages                                                                 |
| `"sse"`               | A `text/event-stream` GET at `ListChannel.url({ id })`        | `EventSource`, Datastar and clients that aren't Effect                          |
| `"websocket"`         | A WebSocket on the same URL, the only one clients can send on | Frequent client messages (cursors, drawing, games), very low latency, both ways |

Clients send through Commands on the first two, as anywhere else in the app. Browsers allow 6 connections per origin over HTTP/1.1, and so 6 `"sse"` Channels across a user's tabs; over HTTP/2 the limit doesn't apply.

### In a Page

An Effect UI Page subscribes to an `"rpc"` Channel with `.channel`, and picks the params from its own:

```ts [app/routes/lists/[list].ts]
export default Page.params({ list: FindList })
	.access("authenticated")
	.model(Schema.Struct({ toast: Schema.NullOr(Schema.String) }))
	.channel(ListChannel, ({ params }) => ({ id: String(params.list.id) }))
	.make({
		init: () => ({ toast: null }),
		update: {
			TodoDone: ($, { by }) => $.set({ toast: `${by} finished a todo` }),
			TodoAdded: ($) => $.model,
			Reconnected: ($) => $.model,
		},
		view: (h, { toast }) => /* ... */,
	});
```

The Channel's messages reach `update` beside the Page's own. The Page subscribes while it shows and leaves when it goes. `.channel` can be called more than once, for several Channels.

**`Reconnected`** comes after the connection broke and came back. Messages sent in between are lost, so this is where the Page fetches again what it shows. A live Query fetches again by itself, so a Page whose data comes from live Queries can ignore it, as above.

### With SSE

An `"sse"` Channel is a plain GET. Each message is an event named by its `_tag`, with the message's JSON as its data:

```ts [modules/todos/api.ts]
export const ListFeed = Channel.make("feeds/:id", {
	messages: ListUpdate,
	access: "anyone",
	transport: "sse",
});
```

```ts
const events = new EventSource(ListFeed.url({ id: "7" }));
events.addEventListener("TodoDone", (event) => {
	const done = JSON.parse(event.data);
});
```

The browser's `EventSource` reconnects by itself; it doesn't get `Reconnected`, so listen for its `open` event instead. A Datastar page that should patch HTML rather than read JSON uses `Datastar.watch` ([Live updates](3-pages.md#live-updates)), which listens on the same Bus.

### With WebSockets

A `"websocket"` Channel also takes what clients send: `incoming` is its Schema, and `receive` runs for each one, in the order they came, as the user who connected:

```ts [modules/boards/api.ts]
import { Effect, Schema } from "effect";
import { Bus } from "spacefn";
import { Channel } from "spacefn/ui";

export const Cursors = Channel.make("boards/:id", {
	transport: "websocket",
	access: "authenticated",
	messages: Schema.TaggedStruct("CursorAt", { user: Schema.Number, x: Schema.Number, y: Schema.Number }),
	incoming: Schema.TaggedStruct("Moved", { x: Schema.Number, y: Schema.Number }),
	receive: ({ x, y }, { user, params }): Effect.Effect<void, unknown, Bus> =>
		Cursors.broadcast(params, { _tag: "CursorAt", user: user.id, x, y }),
});
```

```ts
const socket = new WebSocket(new URL(Cursors.url({ id: "3" }), location.href));
socket.onmessage = (event) => draw(JSON.parse(event.data));
socket.send(JSON.stringify({ _tag: "Moved", x: 10, y: 20 }));
```

- Each message, both ways, is its JSON in a text frame. A frame that doesn't decode closes the socket with code 1007.
- `receive` runs with the request's services. A failure is logged and the socket stays open.
- A `receive` that broadcasts on its own Channel, as above, needs its return type written out: TypeScript can't infer a value from itself.
- The server upgrades on the same port: Bun's and Node's server, `space dev`, and the Worker on Cloudflare. A GET without `Upgrade: websocket` gets 426.

Use WebSockets only when clients send often. For a form or a button, a Command is simpler, and goes through the same access, CSRF and rate limits as the rest of the app.

## Presence

`Channel.presence` is a Channel whose subscribers see each other. Each one joins as what `member` returns for their user:

```ts [modules/todos/api.ts]
export const ListViewers = Channel.presence("lists/:id/viewers", {
	access: { authenticated: ListPolicy.can("view", ({ params }) => List.find(Number(params.id))) },
	member: (user) => ({ id: user.id, name: user.name }),
});
```

Every subscriber gets `Here` with the members when they join, then `Joining` and `Leaving` as others come and go. One user in two tabs is one member: they're `Joining` with the first tab and `Leaving` after the last. Members are signed-in users, so a signed-out visitor is refused even with `"anyone"` access. A Presence Channel can also broadcast, with `messages` as on any Channel.

A Page keeps the list in its Model, as `members`:

```ts [app/routes/lists/[list].ts]
export default Page.params({ list: FindList })
	.model(Schema.Struct({ members: ListViewers.members }))
	.channel(ListViewers, ({ params }) => ({ id: String(params.list.id) }))
	.make({
		init: () => ({ members: [] }),
		update: {
			Here: ($) => $.model,
			Joining: ($) => $.model,
			Leaving: ($) => $.model,
			Reconnected: ($) => $.model,
		},
		view: (h, { members }) => h.p(`${members.length} here`),
	});
```

The Page updates `members` before `update` sees the message, so `update` only does what else should happen, say a toast when someone joins. A Model without `members` is a type error, and a Page subscribes to one Presence Channel.

How quickly a member leaves depends on the Platform. On Cloudflare the Channel's Durable Object sees a connection close at once. On Node each instance refreshes its members' rows on the state database every 15 seconds, and a member whose instance stopped counts as gone after 30.

For a whole app, `examples/mini-saas` shows how many people have an issue open, in `modules/issues/api.ts` and the issue page.

## Platforms

|               | Cloudflare                       | Node and Bun                      | AWS  |
| ------------- | -------------------------------- | --------------------------------- | ---- |
| `"rpc"`       | Yes                              | Yes                               | None |
| `"sse"`       | Yes                              | Yes                               | None |
| `"websocket"` | Yes, on the Worker               | Yes, an upgrade on the same port  | None |
| Presence      | The Durable Object keeps members | Member rows on the state database | None |

AWS has no Channels: Lambda buffers a response, so it can't stream one. `space check` and deploy fail on an AWS App that declares a Channel. A live Query still works there, answered once per request.
