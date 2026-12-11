---
icon: compass
---

# Guides

How to build each part of an app. Each guide puts the logic in `modules/` and `lib/`, then shows the `app/` files that wire it in. Read them in order the first time; each stands alone after that.

The guides build one app as they go: a todo list where people sign in, add todos with attachments, and a `CompleteTodo` Job on a queue finishes the work after a todo is done.

| Guide                                      | What it covers                                                            |
| ------------------------------------------ | ------------------------------------------------------------------------- |
| [The entry](1-entry.md)                    | `app/entry.ts`: services, middleware, extra routes, `onError`             |
| [Routes and middleware](2-routes.md)       | HTTP endpoints, reading input, errors, middleware, CSRF                   |
| [Pages](3-pages.md)                        | Pages: params, access, Queries and Commands, Datastar pages               |
| [Frontend](4-frontend.md)                  | Effect UI pages, server queries and commands, the head, CSS               |
| [Database](5-database.md)                  | Migrations, typed SQL queries, drivers, a database per tenant             |
| [Services](6-services.md)                  | Kv, Blob, Queue, Bus, rate limits, and what backs them per Platform       |
| [Jobs, Events and the schedule](7-jobs.md) | Background Jobs, Events, scheduled tasks, Mail and Notifications          |
| [Auth](8-auth.md)                          | make:auth, sessions, passwords, rate limiting, TOTP, signed tokens, OAuth |
| [Testing](9-testing.md)                    | Testing modules, pages and routes in memory                               |
| [Observe](10-observe.md)                   | The dashboard of requests, exceptions, SQL, Jobs, logs and metrics        |
| [Kit](11-kit.md)                           | The Kit's components, the Theme, forms, tables and the Shell              |
| [Editor](12-editor.md)                     | The VS Code extension: Datastar, the Kit, tokens, navigation and commands |
| [I18n](13-i18n.md)                         | Lang files, choosing the Locale, Overrides, Translated columns            |
| [Several Apps](../8-cloudflare/5-apps.md)  | Cloudflare: a Stack of several Apps, `--app`, deploys                     |
| [Realtime](15-realtime.md)                 | Channels over RPC, SSE and WebSockets, broadcast, Presence                |
| [Docs sites](16-docs.md)                   | Serve a folder of Markdown with the docs reader; Markdown in Pages        |

For whole apps to read, see `examples/`, which ships with these docs in `node_modules/spacefn-docs/examples/`.
