# Phase 1 ships infra/ with these limits

Phase 1 of the v0.12.0 spec moved env, databases, queues, crons and Apps into `infra/`, with `infra/app.ts` as the Alchemy Stack. Where the spec asked for more than fit in one phase, or where the code showed a simpler shape, it went this way instead. Phase 2 picks up the gaps.

## How the type check works

- `App.make` fails to type-check with `{ "uses is missing": ... }` when code reached from the entry (queue and cron handlers, `services`) needs a Resource the App doesn't list. Codegen writes `.space/apps.d.ts`, which `.space/manifest.ts` references, so the check runs in `tsc` with no plugin.
- Pages, routes and middleware are outside the check: they are found by file, not imported from the entry, so their requirements don't reach `App.make`. A missing Resource there fails at startup.
- Kv, Blob, Bus and RateLimiter stay **Capabilities** every App gets from `platform(manifest)`, not Resources an App lists.

## Apps and their names

- An App lists the queues and crons it handles in `consumes`, separate from `uses`; on Cloudflare a consumed queue is the Worker's `consumer:`.
- `manifest.name` is the App's name, not the package's. The starters' one App is `web`. App names exclude `db`, which is the database folder.
- More than one App uses `app/<app>/`. `space dev` and `space build` run one App at a time, picked with `--app` (or `SPACE_APP`); `space deploy` deploys them all.
- Resources two Apps share are created once, keyed by their logical id.

## Codegen and the Stack

- Codegen loads `infra/app.ts` and writes what it found to `.space/<out>/infra.json`, which the Stack reads back at deploy. `#space/infra.ts` is gone.
- Database folders stay at `app/db/<name>/`, each matched to a `Database.make` in `infra/`. `config.json` is gone; a folder with no declaration is `DB_UNDECLARED`.

## Platforms

- `spacefn/cloudflare` and `spacefn/node` are the infra halves; `spacefn/cloudflare/runtime` and `spacefn/node/runtime` are what the Worker and the server run. `spacefn/bun` became `spacefn/node/runtime`.
- The Node Platform's server still runs on Bun, in Docker. The example and starter names `services-bun` and `starter-bun`, are kept for now. The CLI's `--target bun` became `--platform node`; create-spacefn still takes the old spelling.
- `Node.make({ port })` sets the first App's port; each later App gets the next one. It has no Docker context or SSH option, so a deploy runs on the server.
- The Cloudflare Platform has no domain or custom-binding option yet (such as Workers AI).
- On Node, sending to a queue nothing consumes is no longer rejected at send time.
- `space doctor` no longer checks bindings, which `App.make`'s types cover.
