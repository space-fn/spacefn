# Docs findings

What the docs rewrite (branch `claude/docs-rewrite-60b3b3`) found that the docs alone can't fix. Each item is a framework or template change to decide on; the docs describe the code as it is.

## The new app's `_middleware.ts` repeats the built-in CSRF check

`packages/create-spacefn/template/app/routes/_middleware.ts` (and `examples/starter-bun`) export `csrf({ cookie: "session" })`. But `app()` already runs `csrf(options.csrf)` around every request unless the entry sets `csrf: false` (`packages/spacefn/src/http/app.ts`, `outerMiddleware`), and `session` is its default cookie. So every request of a new app is checked twice. Either drop the file from the template, or give it an example that isn't built in. The docs now say the check is built in, and still list the file in the new app's tree.
