---
icon: file-text
---

# Pages

A file in `app/routes/` whose default export is a `Page` from `spacefn/ui` is an [Effect UI](https://effect.website) page. The server renders it with its data, so the first view is fast and works without JavaScript. Then the browser takes over: it goes from page to page without a reload.

A Page is built in steps, each optional, and ends in `.make`. This one shows a todo with its attachments and lets its owner rename it:

```ts [app/routes/todos/[id].ts]
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, Head, UiSchema } from "effect/ui";
import { Page } from "spacefn/ui";

import { FindTodo, ListAttachments, RenameTodo } from "#modules/todos/api.ts";

const Message = UiSchema.TaggedEnum({
	UpdatedTitle: { value: Schema.String },
	SubmittedTitle: {},
	Rejected: { message: Schema.String },
});

// /todos/:id
export default Page.params({ todo: FindTodo })
	.access("authenticated")
	.model(Schema.Struct({ title: Schema.String, alert: Schema.String }))
	.message(Message)
	.queries({
		attachments: { query: ListAttachments, args: ($) => ({ todo: $.props.params.todo.id }) },
	})
	.make({
		init: ($) => ({ title: $.props.params.todo.title, alert: "" }),
		update: {
			UpdatedTitle: ($, { value }) => $.evolve({ title: () => value }),
			SubmittedTitle: ($) =>
				$.run(
					RenameTodo.make({ id: $.props.params.todo.id, title: $.model.title }).pipe(
						Command.match({
							onSuccess: () => Component.noop,
							onFailure: (error) => Message.Rejected({ message: error.message }),
						}),
					),
				),
			Rejected: ($, { message }) => $.evolve({ alert: () => message }),
		},
		head: ({ props }) => [Head.title(props.params.todo.title)],
		view: (h, { title, alert }) =>
			h.main.children(
				h.form.on("submit", Message.SubmittedTitle()).children(
					h.input.value(title).on("input", ({ value }) => Message.UpdatedTitle({ value })),
					h.button.attr("type", "submit").children("Rename"),
				),
				alert ? h.p.attr("role", "alert").children(alert) : null,
				h.ul.children(
					...AsyncResult.getOrElse(h.queries.attachments, () => []).map((file) =>
						h.li.children(file.name),
					),
				),
			),
	});
```

Call `.model` and `.message` before `.queries`, so TypeScript can type the queries' `args`. A Page with nothing to bind starts at whichever step it needs: `Page.model(...)`, `Page.access(...)`, `Page.queries(...)` or `Page.make(...)`.

## Params

`.params` binds each `[name]` in the file's path, and the Page reads them as `$.props.params` (`h.props.params` in `view`):

- **A Query** loads the record: its payload is the segment, as in `FindTodo` with payload `{ id: Schema.FiniteFromString }`, and the param is what it returns. A Query that fails is a `404`. The payload may name the path's other segments too, so in `w/[workspace]/issues/[ref].ts` a `FindIssue` with payload `{ workspace, ref }` can be the `ref` param.
- **A Schema** decodes the segment: `Page.params({ slug: Schema.NonEmptyString })`. A segment that doesn't decode is a `404`.

Why a Query and not a plain id? Because then the page never runs without its record: `Page.params({ todo: FindTodo })` gives every todo page the todo, or a 404, with no lookup of its own.

### Search params

`.search` declares the query string's params the Page reads, each with a Schema that decodes it from the URL's string. A param is `undefined` when the URL leaves it out or it doesn't decode:

```ts
export default Page.search({ q: Schema.String, page: Schema.FiniteFromString })
	.model(Model)
	.message(Message)
	.make({
		init: ($) => ({ query: $.props.search.q ?? "", page: $.props.search.page ?? 1 }), // /todos?q=milk&page=2
		// ...
	});
```

A key the Page didn't declare, such as `$.props.search.qq`, is a type error. Codegen reads the keys from the record, so write it inline in the call. `AppRoute.Todos.href({ search: { q: "milk" } })` links to it.

## Access

`.access` says who may see the page:

- **`"anyone"`**, the default.
- **`"authenticated"`**: a visitor who isn't signed in is sent to `/login?to=<the page>` with a `303`.
- **A Check**, `({ user, payload, params }) => Effect<boolean>`. `false` is a `403`.
- **`{ authenticated: check }`**: signed in, or `/login`, and then the Check, whose `user` is never undefined. `ApiToken.can("todos:read")` is one of these, so a page takes the same [abilities](8-auth.md) as an Endpoint.

These are the forms an Endpoint, Query and Command take, so each page can have its own rule. The server checks the sign-in first, then loads the params (one that names nothing is a `404`), then runs the Check. It gets `params` as loaded, a Query param's record and all, and `payload`, the raw params as strings:

```ts [app/routes/todos/[id]/edit.ts]
export default Page.params({ todo: FindTodo })
	.access({ authenticated: ({ user, params }) => Effect.succeed(params.todo.userId === user.id) })
	.make(/* ... */);
```

A visitor who isn't signed in is turned away before anything loads. A signed-in one can tell a missing record (`404`) from one they may not see (`403`); when that matters, give the param's Query its own `access`.

The server checks it on the request that renders the page. Going from page to page in the browser doesn't ask again, so keep what must stay private behind the access of the Queries and Commands the page calls: the server checks theirs on every call.

## Queries and Commands

`.queries` names the data the page shows. Each entry is a Query and its `args`, and the view reads it as `h.queries.<name>`, an `AsyncResult`. The server runs them before it renders, so the first HTML has the data.

Queries and Commands are declared in a module's `api.ts`, which the browser imports too, and implemented in the `api.server.ts` beside it (see [Modules](../4-folders/2-modules.md)):

```ts [modules/todos/api.ts]
import { Schema } from "effect";
import { Command, Query } from "spacefn/ui";
import { NotFound } from "spacefn/errors";

export const Todo = Schema.Struct({
	id: Schema.Number,
	title: Schema.String,
	done: Schema.Boolean,
	userId: Schema.Number,
});

export const Attachment = Schema.Struct({ key: Schema.String, name: Schema.String });

export const FindTodo = Query.make("FindTodo", {
	payload: { id: Schema.FiniteFromString },
	success: Todo,
	errors: [NotFound],
	access: "authenticated",
	staleTime: "1 minute",
});

export const ListAttachments = Query.make("ListAttachments", {
	payload: { todo: Schema.Number },
	success: Schema.Array(Attachment),
	access: "authenticated",
	staleTime: "1 minute",
});

export const RenameTodo = Command.make("RenameTodo", {
	payload: { id: Schema.Number, title: Schema.NonEmptyString },
	errors: [NotFound],
	access: "authenticated",
	invalidates: ({ id }) => [FindTodo.entry({ id })],
});
```

```ts [modules/todos/api.server.ts]
import { Api } from "spacefn";

import * as Todos from "./todos.ts";

export default Api.handle({
	FindTodo: ({ id }) => Todos.find(id),
	ListAttachments: ({ todo }) => Todos.attachments(todo),
	RenameTodo: Todos.rename,
});
```

`Api.handle` takes one handler for each Query and Command the `api.ts` declares, and TypeScript checks that none is missing. Each declares:

- **`payload`**, what it's called with. A Command's payload that doesn't decode fails with `FieldErrors`, which hold the message for each field.
- **`errors`**, the failures the page may see, typed: `BadRequest`, `NotFound`, `Conflict` and the others `spacefn/ui` exports, or your own `Schema.TaggedErrorClass`. A handler that fails with anything else is a defect: the page sees it as a failure, and the server logs it.
- **`access`**, the same as a Page's, with `payload` the decoded payload. The server checks it on every call.
- **`staleTime`** (Queries), how long a result stays fresh before the page asks again, such as `"1 minute"` or `"forever"`. Every Query but a live one needs it.
- **`invalidates`** (Commands), the Queries to load again when it succeeds.

`$.run(Command.make(payload))` runs a Command. Every Command can fail, with `FieldErrors` if nothing else, so pipe it through `Command.match` to say what the page does either way. `Component.noop` does nothing.

### Live Queries

A Query with `refreshOn` stays current: it runs again in every browser that shows it whenever one of those Events is dispatched, anywhere in the app.

Here every open page's count of open todos updates when any todo is completed:

```ts [modules/todos/api.ts]
export const OpenTodos = Query.make("OpenTodos", {
	success: Schema.Number,
	access: "authenticated",
	refreshOn: ["TodoCompleted"],
});
```

```ts [modules/todos/todos.ts]
yield* TodoCompleted.dispatch({ todo });
```

`refreshOn` lists Event classes or their tags; a tag keeps the Event's code out of the browser bundle, since `api.ts` is imported there. Codegen writes every Event tag the App declares into `.space/register.d.ts`, so a misspelt tag such as `"TodoCompleteed"` is a type error. The server streams the Query's result over the [Bus](6-services.md#bus), and checks `access` again on each run, so a user who loses access stops getting updates.

When the topics depend on who is asking, `refreshOn` is a function of `{ user, payload }`, the user that passed `access` and the decoded payload. It returns Events and topics that spacefn makes for one user, so a page watches its own and not everyone's. The server calls it once, when the page starts watching.

Here a bell shows its user's unread [Notifications](7-jobs.md#notifications), and updates when one is stored or read:

```ts [modules/users/api.ts]
import { Notification, Query } from "spacefn/ui";

export const Bell = Query.make("Bell", {
	success: BellItems,
	access: "authenticated",
	refreshOn: ({ user }) => [Notification.topic(user)],
});
```

For a Query about one record or tenant, scope the Event by a field with `topic`, and watch that field's value with `Event.topic`. A dispatch then reruns only the pages that show its workspace, though the Event's plain tag still reaches every Query that lists it:

```ts [modules/issues/events.ts]
export class IssuesChanged extends Event.Class<IssuesChanged>("IssuesChanged")(
	{ workspace: Model.ref(Workspace) },
	{ topic: "workspace" },
) {}
```

```ts [modules/issues/api.ts]
import { Event, Query } from "spacefn/ui";

export const Issues = Query.make("Issues", {
	payload: { workspace: Schema.String },
	success: IssueList,
	access: "authenticated",
	refreshOn: ({ payload }) => [Event.topic("IssuesChanged", payload.workspace)],
});
```

`Event.topic` takes the Event class or its tag, and the field's value: for a `Model.ref` field, the row or its primary key. Given the class, the key is type-checked against the field.

A live Query takes no `staleTime`: it's fresh while the page is open.

## Head

`head` returns the tags of the page's `<head>`, after the ones in `app/head.ts` (see [Frontend](4-frontend.md#the-head)). It gets `props`, so a Page with params can title itself from them.

## Datastar pages

A page made of server-rendered HTML, with [Datastar](https://data-star.dev) for what it does in the browser, is an [Endpoint](2-routes.md) that answers `` html`...` ``. Its forms and live parts are Endpoints too, each at its own URL:

```ts [app/routes/index.ts]
import { Effect } from "effect";
import { Endpoint } from "spacefn";

import { layout } from "#lib/ui/layout.ts";
import * as Todos from "#modules/todos/todos.ts";
import { todosPage } from "#modules/todos/views.ts";

export default Endpoint.get({ access: "anyone" }).handle(() =>
	Effect.map(Todos.list, (todos) =>
		layout("Todos", todosPage({ todos, add: "/todos/add", live: "/todos/live" })),
	),
);
```

```ts [app/routes/todos/add.ts]
import { Effect } from "effect";
import { Endpoint, redirect } from "spacefn";

import * as Todos from "#modules/todos/todos.ts";

export default Endpoint.post({ body: Todos.Add, access: "anyone" }).handle(({ body }) =>
	Effect.as(Todos.add(body), redirect("/")),
);
```

A body that doesn't decode is a `400`. A Datastar `@post` sends its signals as the body, so the same Endpoint serves a form and a Datastar request.

### HTML

`` html`...` `` escapes every value, so user input is safe to interpolate. Arrays render each item, and `null`, `undefined` and `false` render nothing. `raw(string)` inserts markup you trust as it is.

Escaping markup isn't enough inside a Datastar expression (`data-on:click`, `data-init` and the like), which runs as JavaScript. Interpolate values there with `js(value)`, which writes a JavaScript literal: `` html`<button data-on:click="$choice = ${js(id)}">` ``. A `'${id}'` lets a quote in `id` run as code.

`once(markup)` outputs its markup only where it first appears in the response, like Laravel's `@once`: a component that needs a script can include it, and a page with three of them sends one. Its key is the markup itself; `once("key", markup)` names it instead.

```ts
const datePicker = (name: string) =>
	html`${once(html`<script type="module" src="/date-picker.js"></script>`)}
		<input name="${name}" type="text" />`;
```

### Live updates

An Endpoint that returns `Datastar.watch(buses, render)` keeps part of the page current:

```ts [app/routes/todos/live.ts]
import { Effect } from "effect";
import { Endpoint } from "spacefn";
import { Datastar } from "spacefn/datastar";

import * as Todos from "#modules/todos/todos.ts";
import { todoList } from "#modules/todos/views.ts";

export default Endpoint.get({ access: "anyone" }).handle(() =>
	Datastar.watch(
		[Todos.TodosChanged],
		Effect.map(Todos.list, (todos) => todoList({ todos })),
	),
);
```

```ts
html`<main data-init="@get(${js(props.live)})">${todoList({ todos })}</main>`;
```

When the page loads, Datastar opens the Endpoint. `watch` subscribes to `TodosChanged` on the [Bus](6-services.md#bus), sends `todoList`'s HTML, and sends it again after each message, until the tab closes. Datastar swaps elements in by `id`, so give the rendered elements one. Anything that changes the todos publishes on it:

```ts
yield* TodosChanged.publish("changed");
```

A burst of messages causes one re-render. How to name the ids and signals, and split the markup into components, is in [Frontend](4-frontend.md#datastar). For more control, `Datastar.sse(events)` sends your own events, built with `Datastar.patchElements`, `removeElements`, `patchSignals` and `executeScript`. `Datastar.signals(schema)` decodes the signals a request sent, and `Datastar.isRequest` tells a Datastar request from a plain one.

## Error pages

When a browser navigates to a page that fails, such as a param that names nothing, it gets a small HTML page with the status, such as "404 Not Found", and the error's message. Datastar requests, `fetch` and API clients get the JSON error instead. A custom error page isn't supported yet.
