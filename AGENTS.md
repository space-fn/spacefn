# SPACE Ecosystem

## Check list after each development

- [ ] `pnpm check`
- [ ] `pnpm test`

## Commit convention

- [ ] Each commit must be contextually related human reviewable size within 2 to 3 minutes
- [ ] Commit message must be conventional commit with concise one line message (no body)

## Type strictness

- [ ] No public API takes a free-form string name or key. Declare the name once as a value and pass that value around (`Lock.make("shop-sync", …)` then `ShopSync.acquire(id)`), or type it as a literal union from what was declared (`Policy.can("update")`, `Role.has("admin")`). See ADR 0008

## Landing

Landing: merge
