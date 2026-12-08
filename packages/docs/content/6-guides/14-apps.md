---
icon: apps
---

# Several Apps

A **Stack** can hold more than one **App**: the todo app and its admin, say, or a site and an API. Each App is deployed on its own, with its own routes, entry and Lang files. They share the code in `modules/` and `lib/`, the databases in `database/`, and any Resource they both list.

Why split one product into Apps? Each gets only the secrets and Resources it lists, so the public app never holds the admin's token. Each deploys and scales on its own, and can even run on another Platform. Start with one App, and split when one of these matters.

## One App or several

With one App, its code is `app/`:

```txt
app/
├── entry.ts
├── head.ts
├── theme.css
├── routes/
├── assets/
├── lang/
└── public/
```

With several, each App has a folder of its own, `app/<name>/`, laid out the same way:

```txt
app/
├── web/
│   ├── entry.ts
│   ├── theme.css
│   ├── routes/
│   ├── lang/
│   └── public/
└── admin/
    ├── entry.ts
    ├── routes/
    ├── lang/
    └── public/
infra/
modules/
lib/
database/
```

Everything outside `app/` is shared: `infra/`, `modules/`, `lib/`, `database/`, `console/` and `configs/`. Observe doesn't count: a Stack of one App and Observe keeps `app/`.

## Declaring the Apps

Each App is an `App.make` in `infra/app.ts`, and the Stack lists them all:

```ts [infra/app.ts]
import { App, Locale } from "spacefn";
import { Cloudflare } from "spacefn/cloudflare";
import { Stack } from "spacefn/infra";

import { Main } from "./db.ts";
import { AdminToken, ResendKey } from "./env.ts";
import { Todos } from "./queues.ts";

export const Web = App.make("web", {
	uses: [Main, Todos, ResendKey],
	locale: { default: "en", from: [Locale.query(), Locale.cookie(), Locale.header()] },
});

export const Admin = App.make("admin", {
	uses: [Main, Todos, AdminToken],
});

export default Stack.make("todo", { platform: Cloudflare, apps: [Web, Admin] });
```

An App's name is lowercase letters, digits and `-`, starting with a letter, and can't be `db`. Two Apps can't share a name.

| Field      | What it holds                                                                                 |
| ---------- | --------------------------------------------------------------------------------------------- |
| `uses`     | Every Resource the App's code reads, dispatches to or runs Jobs on                            |
| `platform` | A Platform for this App alone; the Stack's otherwise                                          |
| `lang`     | The default Locale and where a request's Locale comes from. See [I18n](13-i18n.md)            |
| `routes`   | The App's folder. Default: `app` with one App, `app/<name>` with several. Rarely worth moving |
| `modules`  | The folders of `modules/` whose `*.server.ts` files the App serves. Default: every module     |

## Each App's own settings

`uses` is checked per App. `space gen` reads each App's routes, `*.server.ts` files and entry, and `App.make` is a type error when that App's code needs a Resource its own `uses` doesn't list. An App gets only what it lists: above, `Admin` never sees `ResendKey`, and `Web` never sees `AdminToken`.

By default every App serves every `*.server.ts` file, so an App's `uses` covers the needs of each module's Commands and Queries, even those it never calls. `modules` narrows that to the modules the App is for, and its `uses` to what they need:

```ts [infra/app.ts]
export const Admin = App.make("admin", { uses: [Main, AdminToken], modules: ["billing"] });
```

`lib/` and the other code folders are served either way. Codegen writes the names of the `modules/` folders into `.space/register.d.ts`, so a name with no `modules/<name>/` folder is a type error.

`platform` lets Apps of one Stack run in different places:

```ts [infra/app.ts]
import { Node } from "spacefn/node";

export const Admin = App.make("admin", { uses: [Main, AdminToken], platform: Node });
```

A Resource the two then share must work on both Platforms: a `d1` database is Cloudflare's alone, so share a `libsql` or Postgres one reached by its `DB_<NAME>_URL`.

`lang` is per App too. Each App's Locales are the folders in its own `lang/`, and its default Locale's files give its keys.

## Shared Resources

A Resource two Apps list is declared once, in any file in `infra/`, and imported where it's listed. On Cloudflare and AWS it is also created once: above, `Main` is one D1 database that both Apps read and write, and `Todos` is one queue, so `Web` can dispatch `CompleteTodo` to it and `Admin` can run it, as long as both list it in `uses` and `Admin`'s entry lists the Job in `jobs`.

On Node, each App's container has a data volume of its own, holding its file databases, its state database (queues, Kv) and its blobs. Two Node Apps share a database only through `DB_<NAME>_URL`, and a queue is read only by the App that writes to it, so the App that dispatches a Job must also list it in its entry's `jobs`.

## Each App's entry

Every App has its own `entry.ts`, in its folder. Its generated files are in `.space/<name>/`, so it imports its manifest from there:

```ts [app/admin/entry.ts]
import { app, errorPage, resources } from "spacefn";
import { platform } from "spacefn/platform";

import { manifest } from "#space/admin/manifest.ts";

export default app(manifest, {
	services: [platform(manifest), resources(manifest)],
	onError: errorPage,
});
```

The other generated imports move the same way, such as `#space/admin/ui/routes.ts`. A database is the exception: `#space/db/main.ts` is the same for every App, so a Model in `modules/` imports it whichever Apps use it. Its Jobs, Event listeners and schedule are listed in this entry, and only this App runs them. See [The entry](1-entry.md).

An App's `theme.css` is `app/<name>/theme.css`. An App without one uses `app/theme.css`, so Apps that look alike can share it.

An App's static files are `app/<name>/public/`, served at `/`: each App has its own favicon and `robots.txt`. A file both serve goes in both folders. See [`app/public/`](../4-folders/1-app/9-public.md).

## Lang files

Each App's Lang files are in `app/<name>/lang/<locale>/<namespace>.json`, and `space locale:add` copies into the folder of the App it's given:

```sh
space locale:add fr --app web
```

## Generated types

`space gen` writes each App's files to `.space/<name>/`, and three files at the top of `.space/` that every App shares:

```txt
.space/
├── web/          Web's manifest, db/, ui/, lang/ and entry
├── admin/        Admin's
├── apps.d.ts     what each App's code needs, so App.make checks its uses
├── api.d.ts      the Queries and Commands of every api.ts
└── lang.d.ts     the Translation keys and Locales
```

Because `lang.d.ts` is one file for the whole Stack, `t` takes any App's keys and Locales. A key only `Admin` has passes the type check in `Web`'s Pages and is missing there at runtime. Keep each App's keys in Namespaces of their own, such as `admin-users`, so a wrong one is easy to spot.

## The `--app` flag

A command that works on one App takes `--app <name>`. With one App it can be left out. With several, leaving it out fails with an error listing the Apps, except in `space dev`, which serves the first on Node and every App on Cloudflare.

| Command                                      | What `--app` picks                           |
| -------------------------------------------- | -------------------------------------------- |
| `space dev --app <name>`                     | The App to serve, with Observe if it reports |
| `space build --app <name>`                   | The App to build into `dist/`                |
| `space route:list --app <name>`              | Whose Pages and Endpoints to list            |
| `space locale:add`, `locale:set`             | Whose `lang/` and Overrides                  |
| `space feature:activate`, `:deactivate`      | Whose entry to run in                        |
| `space jobs:failed`, `jobs:retry`            | Whose entry to run in                        |
| `space make:page <path> --app <name>`        | Writes to `app/<name>/routes/`               |
| `space make:auth --app <name>`               | Writes its Pages to `app/<name>/routes/`     |
| `space make:scaffold --app <name>`           | Writes its Pages to `app/<name>/routes/`     |
| `space make:theme --from <url> --app <name>` | Rewrites `app/<name>/theme.css`              |

`space gen`, `space deploy` and `space destroy` work on the whole Stack and take no `--app`. A console command picks its App with its `app` field instead; see [console/](../4-folders/10-console.md).

Plain `vite` and `vitest` read the App from `SPACE_APP`, as `space dev` sets it. In tests, `testApp(Admin)` boots whichever App it's given.

## Running them locally

When every App is on Cloudflare, `space dev` runs the whole Stack in workerd through Alchemy. The first App serves on the port, and each next App on the port after it, in the Stack's order.

When an App runs on Node or AWS, `space dev` serves one App in Vite: the Stack's first, or the one named with `space dev --app admin`. It says which it serves, and how to pick another:

```sh
$ space dev
space dev: serving web; pass --app admin for another
```

## Deploying

`space deploy` deploys every App of the Stack, each as its Platform's unit:

| Platform   | Each App becomes                                               |
| ---------- | -------------------------------------------------------------- |
| Cloudflare | a Worker of its own                                            |
| Node       | a Docker image and a container, on the next host port in order |
| AWS        | a Lambda Function with a Function URL                          |

With several Apps, each one's resources are named after it (`web-Worker`, `admin-App`), and the deploy prints one URL per App, by name. On Cloudflare and AWS, a shared database, bucket or queue is created with the first App that lists it. See [Infrastructure](../5-deployment/4-infrastructure.md).
