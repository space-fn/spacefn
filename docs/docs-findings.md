# Docs findings

What the docs rewrite (branch `claude/docs-rewrite-60b3b3`) found that the docs alone can't fix. Each item is a framework or template change to decide on; the docs describe the code as it is.

## The new app's `_middleware.ts` repeats the built-in CSRF check

`packages/create-spacefn/template/app/routes/_middleware.ts` (and `examples/starter-bun`) export `csrf({ cookie: "session" })`. But `app()` already runs `csrf(options.csrf)` around every request unless the entry sets `csrf: false` (`packages/spacefn/src/http/app.ts`, `outerMiddleware`), and `session` is its default cookie. So every request of a new app is checked twice. Either drop the file from the template, or give it an example that isn't built in. The docs now say the check is built in, and still list the file in the new app's tree.

## Cloudflare types break the type-check of spacefn's Kit

Code in `app/durable-objects/` and `app/workflows/` imports `cloudflare:workers` and uses `DurableObjectState`, `DurableObjectNamespace` and `Workflow`. Those types come from `@cloudflare/workers-types`, which the new Cloudflare app doesn't install, and its `configs/tsconfig.json` has `"types": []`. Adding them (`"types": ["@cloudflare/workers-types"]`) makes the app's own code type-check, but then `pnpm check` fails inside spacefn's source, which the app type-checks too: `packages/spacefn/src/kit/components/theme-toggle/theme-toggle.client.ts:21` calls `document.head.append(meta)`, and the Workers types' global `append` wins over the DOM's. So today a Cloudflare app with a Durable Object can't type-check cleanly. Either make that line not depend on the global DOM types, or have the Cloudflare template ship the types in a way that doesn't clash (such as a `.d.ts` that declares only `cloudflare:workers`). The docs say to add `@cloudflare/workers-types`, and don't mention the clash.

## `database/` isn't type-checked

The new app's `configs/tsconfig.json` includes `infra`, `app`, `lib`, `modules`, `console` and `configs`, but not `database`. So `pnpm check` never type-checks a migration or `seed.ts`. A migration still fails loudly, as `space gen` runs it to plan the schema, but a mistake in `seed.ts` shows only when `space db:seed` runs. Adding `"../database"` to `include` would catch it. The docs don't claim either way.

## `TestApp.rpc`'s JSDoc says a defect fails the test

`packages/spacefn/src/testing/index.ts` documents `rpc` with "A defect fails the test", but the call ends in `Effect.exit`, so a defect comes back as a `Die` in the `Exit` like any other failure. The Testing guide follows the code. Either change the comment, or make `rpc` die on a defect.

## An App with Lang files fails the type-check inside spacefn

Once an App has `app/lang/`, codegen registers its keys, and `pnpm check` fails in spacefn's own source: `packages/spacefn/src/lang/lang.ts:245` casts `activeTranslator()` straight to `(k: string, v?: Values) => string`, which TypeScript refuses (TS2352) when the registered `Translate` takes only known keys. Going through `unknown` first (`as unknown as ...`) fixes it. The I18n guide's examples type-check apart from this.
