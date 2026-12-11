# Bun on Laravel Cloud by default, Cloudflare opt-in

spacefn was Cloudflare-first, with Alchemy deploying an `infra/` Stack of several **Apps**. Most apps want traditional hosting, so `spacefn` now targets Bun on Laravel Cloud by default: one App, configured from a Laravel-style `.env`, deployed by Laravel Cloud from the repo, with no Alchemy and no provisioning by `space`. The Cloudflare work is kept, not thrown away: everything Cloudflare-specific (Alchemy, `infra/` and `Stack`, multiple **Apps**, Durable Objects, Workflows, D1, R2 bindings, email routing) moves behind the `spacefn/cloudflare` import path, and its packages (`alchemy`, `@alchemy.run/*`, `@distilled.cloud/cloudflare`) become optional peer dependencies that `npm create spacefn` installs only when the Cloudflare option is chosen.

## Consequences

- App-facing APIs (Models, Jobs, Events, Pages, Kit, Policies, Console commands) stay shared. Each Capability gets a Bun backend that runs on Laravel Cloud's managed services and a Cloudflare backend under `spacefn/cloudflare`.
- The default package's code must not import from `spacefn/cloudflare` or its peers, so a Bun app installs and builds without them.
- Laravel Cloud runs any shell command for a Bun app, so `space` is the one entry point there: the start command, deploy commands (migrations), background processes (queue workers), scheduled commands and one-off console commands are all `bun space <command>`, and an App's own `console/` files run the same way.
