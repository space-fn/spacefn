# Apps are least-privilege, checked by types

Each **App** in `infra/app.ts` lists the **Resources** it may use, env variables included, and `App.make` fails to type-check when the App's routes or handlers need a service it doesn't list. This puts real complexity into `App.make`'s types, in exchange for a missing binding failing at build time instead of in production; if it can't be typed well, a startup check replaces it rather than dropping the rule.
