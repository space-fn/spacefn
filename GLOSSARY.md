# spacefn

An Effect-first full-stack TypeScript framework with Laravel's conventions, that deploys anywhere Alchemy does.

## Language

**Capability**:
Something the app uses without caring where it runs, such as Kv, Blob, Queue, Db, Bus or Mail, each an Effect service.
_Avoid_: feature, driver, adapter

**Platform**:
Where the app runs (Cloudflare Workers, a long-running Bun or Node server, AWS Lambda), as a package that provides every **Capability** and the Alchemy resources behind them.
_Avoid_: target, runtime, provider

**App**:
One deployable unit of a project (one Worker, container or Lambda), declared in `infra/app.ts` with its routes, its entry and the **Resources** it may use; a project can have several.
_Avoid_: service, worker, deployment

**Resource**:
A thing an **App** uses that exists outside its code, such as a database, queue or bucket, declared as a typed value in `infra/` and backed by whatever the **Platform** provides.
_Avoid_: binding, infrastructure item

**Query**:
A named read a **Page** asks the server for, declared in a module's `api.ts` with its payload, result, `errors` and `access`.
_Avoid_: loader, fetch, endpoint

**Command**:
A named change a **Page** asks the server to make, declared like a **Query** and handled in the module's `api.server.ts`.
_Avoid_: action, mutation, endpoint

**Page**:
A route file under `app/routes/` (or `app/<app>/routes/`) that default-exports a `Page` builder: its params, **Queries**, model, messages and view, ending in an Effect UI component.
_Avoid_: view, screen, component

**Model**:
A Schema class for one table of one database, declared in its module, that reads and writes rows through a typed query builder.
_Avoid_: entity, record, repository

**Job**:
A Schema class for work done later on a **Queue** **Resource**, carrying its own handler, dispatched from server code and run by the **Apps** that list it.
_Avoid_: task, message, worker

**Event**:
A Schema class for something that happened, dispatched once and handled by every listener the **App**'s entry wires to it.
_Avoid_: signal, hook, notification

**Endpoint**:
A route file that default-exports a typed HTTP handler for callers other than **Pages**, such as webhooks or a public API, with the same params and required access as a **Command**.
_Avoid_: controller, API route, handler

**Observe**:
The built-in observability dashboard: an **App** that `Observe.make()` in `infra/` adds to the Stack, which every other **App** reports its traces, exceptions, logs and metrics to over OTLP.
_Avoid_: telescope, monitor, APM

**Telemetry store**:
The **Capability** where **Observe** keeps traces, logs and metrics: Basin on Cloudflare, ClickHouse on Node, Bun and AWS, and SQLite in `space dev`.
_Avoid_: analytics database, warehouse, sink

**Exception group**:
All exceptions with the same fingerprint, kept in **Observe**'s own database with its counts, first and last seen, and status (open, resolved, ignored).
_Avoid_: issue, error, incident

**Feature**:
A named switch declared with `Feature.make`, resolved once per user (or other scope) and stored, that server code checks before taking a new path.
_Avoid_: flag, toggle, experiment

**API token**:
A personal access token a user creates for callers that have no session, stored hashed, carrying typed abilities that an **Endpoint**'s `access` requires.
_Avoid_: API key, bearer, PAT

**Kit**:
The styled UI pieces spacefn ships: one stylesheet and markup contract (`ui-<name>` classes, `data-variant`, CSS layers), drawn by Effect UI builders in **Pages** (`spacefn/ui/kit`) and by `html` helpers in Datastar pages (`spacefn/ui/html`).
_Avoid_: design system, component library, widgets

**Theme**:
An **App**'s user-owned `theme.css` that holds only the **Kit**'s tokens, as `light-dark()` pairs with shadcn names, over the **Kit**'s shadcn neutral default, so each **App** changes its look without changing markup.
_Avoid_: skin, palette, design tokens file

**Shell**:
The **Kit**'s frame around signed-in **Pages**: sidebar, top bar, breadcrumbs, account menu, a ⌘K palette of the App's **Pages**, and toasts.
_Avoid_: layout, chrome, app frame
