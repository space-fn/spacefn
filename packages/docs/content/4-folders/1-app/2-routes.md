---
title: routes/
icon: route
---

# app/routes/

A file per URL. The path of a file is the URL it answers, and its default export says how: a `Page` is an [Effect UI](https://effect.website) page the server renders and the browser takes over, and an `Endpoint` answers one HTTP method, for webhooks, APIs and Datastar.

```txt
app/routes/
├── _middleware.ts         wraps every request
├── index.ts               /
├── about.ts               /about
├── health.ts              /health
├── todos/
│   ├── index.ts           /todos
│   └── [id].ts            /todos/:id
├── files/
│   └── [...path].ts       /files/*
├── (admin)/
│   ├── _middleware.ts     wraps only the files in (admin)/
│   └── users.ts           /users
└── debug.dev.ts           /debug, only under space dev
```

## File names

| Name             | Matches                                               |
| ---------------- | ----------------------------------------------------- |
| `index.ts`       | the folder's own URL                                  |
| `about.ts`       | `/about`                                              |
| `[id].ts`        | one segment, bound with `.params`                     |
| `[...path].ts`   | the rest of the path, as `path`                       |
| `(group)/`       | nothing: a group organizes files without a URL        |
| `_middleware.ts` | wraps the requests to its folder and the ones below   |
| `_anything.ts`   | nothing: private, never a Page or Endpoint            |
| `name.dev.ts`    | only under `space dev`; `name.prod.ts` only in builds |

Parameter names are identifiers (`[userId]`, not `[user-id]`). Two files for the same URL shape, such as `[id].ts` and `[slug].ts` in one folder, are an error from `space gen`, and so is a file in [`public/`](../4-public.md) at a Page's or Endpoint's URL.

## An Endpoint

```ts [app/routes/todos/[id].ts]
import { Schema } from "effect";
import { Endpoint } from "spacefn";

import * as Todos from "#modules/todos/todos.ts";

const params = { id: Schema.FiniteFromString };

export default [
	Endpoint.get({ params, access: "anyone" }).handle(({ params }) => Todos.find(params.id)),
	Endpoint.delete({ params, access: "authenticated" }).handle(({ params }) =>
		Todos.remove(params.id),
	),
];
```

A value is answered as JSON, a string as text, `` html`...` `` as HTML, nothing as `204`. A method the file doesn't handle is `405`.

## A Page

A file whose default export is a `Page` from `spacefn/ui` is an Effect UI page.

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

All of them make one app: the server renders the page for the URL, inside the folder's middleware, and the browser hydrates it and goes from page to page without a reload. A Page with params binds them with `.params`, and reads them as `$.props.params` (see [Pages](../../6-guides/3-pages.md)).

## A Datastar page

A Datastar page is an Endpoint that answers `` html`...` ``; its forms post to Endpoints of their own:

```ts [app/routes/index.ts]
import { Effect } from "effect";
import { Endpoint } from "spacefn";

import { layout } from "#lib/ui/layout.ts";
import * as Todos from "#modules/todos/todos.ts";
import { todosPage } from "#modules/todos/views.ts";

export default Endpoint.get({ access: "anyone" }).handle(() =>
	Effect.map(Todos.list, (todos) => layout("Todos", todosPage({ todos, add: "/todos/add" }))),
);
```

## Middleware

`_middleware.ts` exports one `middleware(...)`, or an array that runs in order. The one at the top wraps every request, including the 404 for a URL nothing serves; one in a folder wraps that folder and its subfolders, inside the outer ones.

```ts [app/routes/_middleware.ts]
import { Effect } from "effect";
import { HttpServerResponse } from "effect/http";
import { middleware } from "spacefn";

export default middleware((next) =>
	Effect.map(next, HttpServerResponse.setHeader("x-frame-options", "DENY")),
);
```

Read more in [Endpoints and middleware](../../6-guides/2-routes.md) and [Pages](../../6-guides/3-pages.md).
