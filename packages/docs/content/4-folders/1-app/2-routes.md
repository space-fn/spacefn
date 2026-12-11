---
title: routes/
icon: route
---

# app/routes/

`app/routes/` has one file per URL. Where a file sits is the URL it answers, and what it exports says how:

- a **`Page`** (from `spacefn/ui`) is an [Effect UI](../../6-guides/3-pages.md) page. The server renders it, and the browser takes over and moves between pages without a reload.
- an **`Endpoint`** (from `spacefn`) answers one HTTP method: an API, a webhook, a Datastar page.

Why files and not a list of routes? Because the URL of a page is then plain to see in the file tree, and there's no route table to keep in step with the files.

```txt
app/routes/
├── _middleware.ts         wraps every request
├── index.ts               /
├── about.ts               /about
├── todos/
│   ├── index.ts           /todos
│   ├── new.ts             /todos/new
│   └── [id].ts            /todos/:id
├── api/
│   └── todos.ts           /api/todos
├── files/
│   └── [...path].ts       /files/*
├── (admin)/
│   ├── _middleware.ts     wraps only the files in (admin)/
│   └── users.ts           /users
└── debug.dev.ts           /debug, only under space dev
```

Every App also answers `GET /up` on its own, as a health check for load balancers: `200` while it's running. With `?deep` it also pings each Resource the App uses, and answers `503` when one is down. You don't write a file for it.

## File names

| Name             | Matches                                                       |
| ---------------- | ------------------------------------------------------------- |
| `index.ts`       | the folder's own URL                                          |
| `about.ts`       | `/about`                                                      |
| `[id].ts`        | one segment, bound with `.params`                             |
| `[...path].ts`   | the rest of the path, as the param `path`; always the last    |
| `(group)/`       | nothing: a group organizes files without adding to the URL    |
| `_middleware.ts` | wraps the requests to its folder and the ones below           |
| `_anything.ts`   | nothing: private, never a Page or Endpoint                    |
| `name.test.ts`   | nothing: a test, so it can sit beside the file it tests       |
| `name.dev.ts`    | only under `space dev`; `name.prod.ts` only in builds/deploys |

When two files could match a URL, the most specific wins: a plain name beats `[param]`, which beats `[...rest]`. So `todos/new.ts` answers `/todos/new`, and `todos/[id].ts` every other `/todos/...`.

`space gen` checks the names before the app starts, and stops with an error that names the file:

- A param name is an identifier, `[userId]` and not `[user-id]`, and a catch-all is the last segment (`ROUTE_BAD_SEGMENT`).
- Two files for one URL shape, such as `todos/[id].ts` and `todos/[slug].ts`, are `ROUTE_DUP`.
- A file in [`app/public/`](9-public.md) at the URL of a Page or Endpoint is `PUBLIC_SHADOWS_ROUTE`.

## An Endpoint

An Endpoint says its method, what it reads from the request, and who may call it. Export an array to answer several methods from one file:

```ts [app/routes/todos/[id].ts]
import { Schema } from "effect";
import { Endpoint } from "spacefn";

import * as Todos from "#modules/todos/todos.ts";

// /todos/abc is a 404: "abc" isn't a number.
const params = { id: Schema.FiniteFromString };

export default [
	// GET /todos/42 answers the todo as JSON.
	Endpoint.get({ params, access: "anyone" }).handle(({ params }) => Todos.find(params.id)),
	// DELETE /todos/42 answers 204, as the handler returns nothing.
	Endpoint.delete({ params, access: "authenticated" }).handle(({ params }) =>
		Todos.remove(params.id),
	),
];
```

What the handler returns decides the response:

| Handler returns         | Response         |
| ----------------------- | ---------------- |
| an `HttpServerResponse` | sent as it is    |
| `` html`...` ``         | HTML             |
| a string                | plain text       |
| nothing (`undefined`)   | `204 No Content` |
| any other value         | JSON             |

A method no Endpoint in the file handles is a `405`, with an `Allow` header that lists the ones it does. Exporting anything other than Endpoints, or two for the same method, is `ROUTE_EXPORT`.

## A Page

A file that imports from `spacefn/ui` or `effect/ui` is a Page file, and its default export is a `Page`:

```ts [app/routes/counter.ts]
import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Page } from "spacefn/ui";

const Message = UiSchema.TaggedEnum({ ClickedIncrement: {} });

export default Page.model(Schema.Struct({ count: Schema.Number }))
	.message(Message)
	.make({
		init: () => ({ count: 0 }),
		update: { ClickedIncrement: ($) => $.evolve({ count: (count) => count + 1 }) },
		view: (h, { count }) =>
			h.button.on("click", Message.ClickedIncrement()).children(`Clicked ${count} times`),
	});
```

All the Pages make one app: the server renders the page for the URL, inside its folders' middleware, and the browser goes from page to page without a reload. A Page in `[id].ts` binds its params with `.params` and reads them as `$.props.params`. See [Pages](../../6-guides/3-pages.md).

> [!IMPORTANT] An Endpoint file never imports `Page`, `effect/ui` or `spacefn/kit`
> spacefn tells the two kinds apart by their imports, without running the file. A file that imports `Page` from `spacefn/ui`, or anything from `effect/ui` or `spacefn/kit`, even a type, is read as a Page. An Endpoint can import other names from `spacefn/ui`, such as `Locale`.

## A Datastar page

A Datastar page is an Endpoint that answers `` html`...` ``. Its forms post to Endpoints of their own, which answer with Datastar events. The list is a function both of them call:

```ts [modules/todos/views.ts]
import { html } from "spacefn/html";

import type { Todo } from "./models.ts";

/** The list of todos. Its id lets Datastar swap it in after each change. */
export const todoList = (todos: readonly Todo[]) =>
	html`<ul id="todos">
		${todos.map((todo) => html`<li>${todo.title}</li>`)}
	</ul>`;
```

```ts [app/routes/index.ts]
import { Effect } from "effect";
import { Endpoint } from "spacefn";
import { assets } from "spacefn/assets";
import { html } from "spacefn/html";

import * as Todos from "#modules/todos/todos.ts";
import { todoList } from "#modules/todos/views.ts";

const DATASTAR = "https://cdn.jsdelivr.net/gh/starfederation/datastar@v1.0.5/bundles/datastar.js";

// GET / answers the whole page. The form posts the `title` signal to /todos/add.
export default Endpoint.get({ access: "anyone" }).handle(() =>
	Effect.map(
		Todos.list,
		(todos) => html`<!doctype html>
			<html lang="en">
				<head>
					<title>Todos</title>
					${assets("site")}
					<script type="module" src="${DATASTAR}"></script>
				</head>
				<body data-signals="{title: ''}">
					<form data-on:submit__prevent="@post('/todos/add')">
						<input data-bind:title placeholder="What needs doing?" />
						<button>Add</button>
					</form>
					${todoList(todos)}
				</body>
			</html>`,
	),
);
```

```ts [app/routes/todos/add.ts]
import { Effect, Schema } from "effect";
import { Endpoint } from "spacefn";
import { Datastar } from "spacefn/datastar";

import * as Todos from "#modules/todos/todos.ts";
import { todoList } from "#modules/todos/views.ts";

const NewTodo = Schema.Struct({ title: Schema.NonEmptyString });

// POST /todos/add gets the page's signals as its body. It adds the todo, and
// answers with the new list and an empty title, as Datastar events.
export default Endpoint.post({ body: NewTodo, access: "anyone" }).handle(({ body }) =>
	Effect.gen(function* () {
		yield* Todos.add(body);
		const todos = yield* Todos.list;
		return yield* Datastar.sse([
			Datastar.patchElements(todoList(todos)),
			Datastar.patchSignals({ title: "" }),
		]);
	}),
);
```

`html` escapes every value you put in it, so a todo titled `<script>` shows as text. See [Frontend](../../6-guides/4-frontend.md) for Datastar and loading `app/assets/`.

## Middleware

`_middleware.ts` exports one `middleware(...)`, or an array that runs in order. It gets the rest of the request as `next`, and can change the response or answer on its own.

The one in `app/routes/` wraps every request, even the 404 for a URL nothing answers. One in a folder wraps that folder and the ones below it, inside the outer ones. Here every page under `/admin` refuses to be shown in a frame:

```ts [app/routes/admin/_middleware.ts]
import { Effect } from "effect";
import { HttpServerResponse } from "effect/http";
import { Middleware } from "spacefn";

export default Middleware.make((next) =>
	Effect.map(next, HttpServerResponse.setHeader("x-frame-options", "DENY")),
);
```

Exporting anything but middleware stops the App as it starts, with `MIDDLEWARE_EXPORT`. For what wraps the whole App, outside the folders, use `before` in [`entry.ts`](1-entry.md).

Read more in [Endpoints and middleware](../../6-guides/2-routes.md) and [Pages](../../6-guides/3-pages.md).
