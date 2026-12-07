# Phase 2 settles the request path this way

Phase 2 of the v0.12.0 spec replaced `route`, `page`, `action` and the `Query.Service`/`Command.Service` layers with Pages, Endpoints, `Query.make`, `Command.make` and `Api.handle`. The spec left some choices open, and some of what it asked for depends on later phases. This records how each went.

## Pages

- A Page reads its bound params as `$.props.params` (`h.props.params` in `view`). A Query param is what the Query returns; a Schema param is the decoded segment. Either failing is a `404`.
- `access` gets the raw params as strings, since it runs before the Query params load. It runs before the params' Queries and the page's queries.
- Outcomes: `"authenticated"` with no user is a `303` to `/login`; a policy that answers `false` is a `403`; a param that doesn't bind is a `404`.
- The server binds the Query params to decide the status, and the render loads them again as queries, so a Query param runs twice on the first request.
- Moving from Page to Page in the browser doesn't check the Page's `access` again. Queries and Commands check theirs on every call, so that is where private data stays private.
- `.model` and `.message` come before `.queries`, so TypeScript can type `args`. `Page.access`, `Page.model`, `Page.queries` and `Page.make` start a Page without params.
- A Query param replaces folder middleware that loaded a record, such as mini-shopify's `requireShop`.

## Endpoints

- A handler gets `{ params, query, body, user }`. A route file exports one Endpoint or an array, one per method.
- A `body` that doesn't decode is a `400`, for forms and Datastar alike. The Datastar example's bad vote used to re-render the page; it is now a `400`.
- The per-route `handle` wrapper is gone: an Endpoint's `access` or its handler does that job. Folder `_middleware.ts` stays as it was.
- Datastar's `page()` and `action()` are gone. A Datastar page is an Endpoint that answers `html`, and each of its actions is an Endpoint at its own URL (`/poll/vote`, `/poll/live`).

## Queries and Commands

- `Command.make` always adds `FieldErrors` for a payload that doesn't decode, so every Command call site pipes through `Command.match`. Queries have no `FieldErrors`.
- A handler in `Api.handle` may fail with anything. Declared `errors` reach the page typed; anything else is a defect.
- `access` refusals are typed (`Unauthorized`, `Forbidden`) on the server and reach the browser as defects over RPC, unless the Query or Command declares them.
- `invalidates` is passed through to effect/ui as it is.
- RPC tags are the bare names (`AddTodo`), so a name is unique across the app's modules. `ApiRegistry` is one registry for every App.
- `spacefn/ui` re-exports the browser-safe errors (`BadRequest`, `Conflict`, `Forbidden`, `NotFound`, `Unauthorized`) so `api.ts` can declare them.
- With no user type registered, `User` is `object`.

## Not done here

- `refreshOn` is not implemented: it needs Events (phase 4) and the Bus fan-out of phase 8. `Query.make` has no stream form either, so the starters' live todo list became a Query that `AddTodo` and `ToggleTodo` refresh with `invalidates`. Other tabs see changes on their next load.
- `sessionAuth().layer` provides `CurrentUser` for now. The Auth Capability (phase 5) replaces it.
- A Page's requirements are not in `.space/apps.d.ts`, so a Resource a Page's Queries need but its App doesn't list fails at startup, as routes did in phase 1.
