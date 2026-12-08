# Names are declared once, then used as values or typed literals

Spacefn should catch a misspelled name at type-check time, not in production. So no public API takes a free-form string where a name or key is meant. A name is declared once, and everything else uses that declaration.

- **Option 1, a declared value:** `const ShopSync = Lock.make("shop-sync", { key: Schema.String })`, then `ShopSync.acquire(shopId)`. The string appears once, in the declaration. Models, Jobs, Events, Queues, Buckets, Channels, Cache keys and Column refs already work this way.
- **Option 2, a typed literal:** where a name comes from a declared set, the parameter is that set's literal union, such as a Policy's Actions, `Register`'s Roles, a field's Variants, the App's Locales or Translation keys. A typo is a type error.
- **A key made from data** goes through the declaration's typed key, such as `key: Schema.String` or a function of a Job's payload. It's never a template string assembled at each call site.
- **Low-level Capabilities** (`Kv`, the Bus) may keep string keys inside spacefn. App-facing APIs wrap them in declared values.

## Consequences

- `rateLimit(key: string, …)` is replaced by a declared `RateLimit.make(name, { key, limit, window })`.
- `Lock` is declared with `Lock.make`, not called with a string key.
- New APIs are reviewed against this rule, and existing App-facing string-keyed APIs are audited in wave 1.
