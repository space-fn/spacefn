---
icon: bulb
---

# Best practices

How to keep a spacefn app easy to change as it grows. None of this is enforced; it's how the docs, the new app and the examples are written, so following it means every example applies to your app as is.

## Keep `app/` to wiring

A file in `app/` connects code to a URL, a queue or a schedule. It reads input, calls a module, and passes the result to a view. When an Endpoint or Page file grows logic of its own, move that logic into the feature's module.

```ts [app/routes/todos/[id].ts]
// Good: the Endpoint says what's connected, the module does the work.
export default Endpoint.get({ params: { id: Schema.FiniteFromString }, access: "anyone" }).handle(
	({ params }) => Todos.find(params.id),
);
```

## One folder per feature

Put everything about a feature in `modules/<feature>/`: its logic, queries and commands, components, styles and tests. Deleting the folder (and the `app/` files that point at it) removes the feature. Shared code goes in `lib/`, which never imports `modules/`, so imports run one way: `app/` → `modules/` → `lib/`.

When two features need the same thing, move it to `lib/` instead of importing one feature from the other in both directions.

## Name what the feature does

Export functions named for the domain, not for HTTP: `Todos.add`, `Orders.refund`, `Sessions.deleteExpired`. Then a Command, an Endpoint, a Job and a scheduled task can all call the same one, and the name still fits.

## Pages only wire

A page in `app/routes/` holds its model, its messages and its view, and runs the queries and commands its feature declares in `modules/<feature>/api.ts`. What they do is in the feature's functions, which `api.server.ts` calls. A view helper that more than one page uses takes the page's `h` and plain values:

```ts
export const card = <M, C extends View.Children<M>>(h: Html.H<M>, children: C) =>
	h.article.class("card").children(children);
```

Keep what the server must decide, such as whether a name is taken, in the command, and fail it with a typed error the page turns into a message.

## Decode at the edge

Read every input through a Schema: a command's `args`, `Input.params`, `Input.query`, `Input.body`, a queue's `body`. Inside the module, values are already the right type, so the code doesn't check them again. Keep the schema in the module, next to the function that takes it (`Todos.NewTodo`), and let the `app/` file reference it.

## Fail with typed errors

Fail with spacefn's errors (`NotFound`, `Forbidden`, `Conflict`, ...) for what a client should see, and your own tagged errors for the rest. Don't throw: an exception is a defect, logged and answered with an opaque `500`. Handle a failure where you can do something about it, with `Effect.catchTag`.

## Keep data in Models, and SQL in files

Read and write one table's rows through its Model. What a Model can't say, a join, an aggregate, an update that must be one statement, goes in a file in `database/<name>/queries/`, so `space gen` types and checks it against the schema. Reach for `` sql`...` `` only when a query really is dynamic. Migrations only move forward: never edit one that has run, add the next.

## Make jobs safe to repeat

Jobs are delivered at least once, and a failed one is retried. Write them so running one twice does no harm: check whether the work is done, or use an `INSERT ... ON CONFLICT`. Scheduled tasks run once per process on Node, so run one schedule process.

## Configure through `infra/env.ts`

Declare every variable the app reads as a Resource with its type, such as `Env.string("GREETING")`, read it with `yield* Greeting`, and list it in the App's `uses`. Don't read `process.env`: it isn't checked, and it doesn't exist the same way on every Platform. Mark keys and tokens `Env.secret()`, so they stay out of logs and become secrets on deploy.

## Load only what a page uses

Every Effect UI page loads `app/assets/site.*`, so keep it to what every page needs. Code a component needs is imported by the component, and bundled with the pages.

## Test through the app

Test a feature the way it's used: `testApp(Web)` boots the App from `infra/app.ts` in memory, with its real pages, routes and commands, and `fetch` and `rpc` drive them. Test a module's functions directly when the logic has cases a page can't easily reach. Keep each test next to the code it tests.

## Don't touch what's generated

`.space/` is rewritten from `app/` on every change. When something there looks wrong, the cause is in `app/` or `configs/`, and `space gen` names the file. Never commit it.
