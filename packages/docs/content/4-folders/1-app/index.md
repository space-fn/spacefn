---
icon: folder-code
---

# app/

`app/` is the folder spacefn reads. It finds the Pages, Endpoints and middleware by where their files sit, and writes the wiring for them into [`.space/`](../7-space.md).

spacefn reads these files **without running them**. So `space gen` is fast, and a mistake such as two files for one URL is an error that names the file before the app starts.

```txt
app/
├── entry.ts             the app: services, middleware, Jobs, schedule, onError
├── head.ts              the <head> every Effect UI page starts from
├── theme.css            the Kit's colors and radius
├── routes/              Pages and Endpoints, by URL
├── assets/              browser scripts and styles, bundled by Vite
├── lang/                translations: lang/<locale>/<namespace>.json
├── public/              files served as they are at /
├── durable-objects/     Durable Object classes (Cloudflare only)
└── workflows/           Workflow classes (Cloudflare only)
```

`entry.ts` is required: without it, `space gen` stops with `ENTRY_MISSING`. Every other file and folder is optional.

| Path                                                          | Page                                              |
| ------------------------------------------------------------- | ------------------------------------------------- |
| [`entry.ts`](1-entry.md)                                      | The app itself                                    |
| `head.ts`                                                     | [Frontend](../../6-guides/4-frontend.md#the-head) |
| `theme.css`                                                   | [Kit](../../6-guides/11-kit.md)                   |
| [`routes/`](2-routes.md)                                      | A file per URL                                    |
| [`assets/`](6-assets.md)                                      | Scripts and stylesheets for the browser           |
| `lang/`                                                       | [I18n](../../6-guides/13-i18n.md)                 |
| [`public/`](9-public.md)                                      | Static files at fixed URLs                        |
| [`durable-objects/`](../../8-cloudflare/6-durable-objects.md) | Durable Objects                                   |
| [`workflows/`](../../8-cloudflare/7-workflows.md)             | Workflows                                         |

A folder the Platform can't run, such as `durable-objects/` on Bun, stops `space gen` with `PLATFORM_UNSUPPORTED`.

On Cloudflare, with [several Apps](../../8-cloudflare/5-apps.md) in one Stack, each App has this layout in `app/<name>/` instead.

## Wiring only

A file in `app/` connects code to something outside: a URL, a queue, the schedule. The code itself lives in [`modules/`](../2-modules.md) and [`lib/`](../3-lib.md).

Why? Because then each file in `app/` reads as a short list of what's connected, and the logic sits where a test, a Job or another page can reach it too. An Endpoint reads its input and calls a module:

```ts [app/routes/api/todos.ts]
import { Endpoint } from "spacefn";

import * as Todos from "#modules/todos/todos.ts";

// GET /api/todos answers every todo, as JSON.
export default Endpoint.get({ access: "anyone" }).handle(() => Todos.list);
```

The Jobs an App runs, the listeners of its Events and its schedule are wiring too. They are listed in [`entry.ts`](1-entry.md), under `jobs`, `listen` and `schedule`.

spacefn doesn't check this. It's how the docs, the new app and the examples are written; see [Best practices](../../3-best-practices.md#keep-app-to-wiring).

## Rules for every folder

- **One default export**, made with its helper: a `Page` from `spacefn/ui`, an `Endpoint` (or an array of them, one per method), a `middleware(...)` (or an array). Anything else is an error that names the file.
- **Private files:** a file or folder whose name starts with `_` is skipped, except `_middleware.ts`.
- **Tests:** `*.test.ts` and `*.spec.ts` are skipped, so a test can sit beside the file it tests.
- **Dev-only and prod-only routes:** in `routes/`, `name.dev.ts` exists only under `space dev`, and `name.prod.ts` only in builds and deploys.
- **Names:** Durable Object and Workflow files are lowercase letters, digits and `-`, starting with a letter: `todo-room.ts`. Anything else is `NAME_INVALID`.
