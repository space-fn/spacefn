---
icon: folder-code
---

# app/

`app/` is the folder spacefn reads. It finds the Pages and Endpoints by where their files are, and writes the wiring for them into [`.space/`](../7-space.md). It reads the files without running them, so `space gen` is fast and safe.

```txt
app/
├── entry.ts
├── head.ts
├── routes/
├── assets/
├── durable-objects/
└── workflows/
```

Every folder is optional; `entry.ts` is required. `head.ts` is the head every Effect UI page starts from (see [Frontend](../../6-guides/4-frontend.md#the-head)). A folder the Platform can't run, such as `durable-objects/` on Node, stops `space gen` with an error that says so.

## Wiring only

A file in `app/` connects code to something spacefn serves: a URL. The code itself lives in [`modules/`](../2-modules.md) and [`lib/`](../3-lib.md). An Endpoint reads its input and calls a module; a Page passes a module's data to a view. That keeps each file in `app/` short enough to read as a list of what's connected:

```ts [app/routes/todos.ts]
import { Endpoint } from "spacefn";

import * as Todos from "#modules/todos/todos.ts";

export default Endpoint.get({ access: "anyone" }).handle(() => Todos.list);
```

The Jobs an App runs, the listeners of its Events and its schedule are wiring too, listed in [`entry.ts`](1-entry.md)'s `jobs`, `listen` and `schedule`.

spacefn doesn't check this; it's how the docs and the examples are written.

## Rules for every folder

- **One default export**, made with its helper: a `Page` from `spacefn/ui`, an `Endpoint` (or an array of them, one per method), `middleware(...)`. Anything else is an error naming the file.
- **Private files:** a file or folder starting with `_` is skipped, except `_middleware.ts`.
- **Tests:** `*.test.ts` and `*.spec.ts` are skipped, so a test can sit beside the file it tests.
- **Dev-only and prod-only routes:** in `routes/`, `name.dev.ts` exists only under `space dev`, `name.prod.ts` only in builds and deploys.
- **Names:** Durable Object and workflow files are named in lowercase letters, digits and `-`, starting with a letter: `order-jobs.ts`.
