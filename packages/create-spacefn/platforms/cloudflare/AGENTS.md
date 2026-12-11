# Notes for coding agents

This is a spacefn app, on Effect 4. spacefn's docs (`content/`) and example apps (`examples/`) for the installed version are in `node_modules/spacefn-docs/`: read them before guessing an API.

- `app/` wires the runtime: Pages and Endpoints in `app/routes/`, jobs and the entry. A Page (`Page` from `spacefn/ui`) holds its view; its logic comes from `modules/` and `lib/`.
- A feature's logic, queries, commands and tests go in `modules/<feature>/`. Its `api.ts` declares the Queries and Commands with `Query.make` and `Command.make`, each with its `access`, and the browser imports it, so it imports only `effect` and `spacefn/ui`; `api.server.ts` beside it implements them with `Api.handle`. Code shared by features (UI kit, design tokens, helpers) goes in `lib/`, which doesn't import `modules/`.
- A table is a Model (`Model.Class` from `spacefn`) in its feature's `models.ts`, on the database `config/db.ts` declares (`db: Main`, imported from `#config/db.ts`). Change the schema with a new migration in `database/<name>/migrations/` (forward-only: never edit one that ran); `tsrs` flags a Model that no longer matches. A query a Model can't say goes in `database/<name>/queries/*.sql`.
- `.space/` is generated: never edit it. After adding, removing or renaming a file in `app/`, run `npx space gen` (`npm run dev` does it on its own).
- `config/` declares the Resources (env variables, databases, queues), and `infra/app.ts` the Stack. An App gets only what its `uses` lists; `tsrs` says what's missing. Deploys import both, so they import only `spacefn` and `effect`.
- Check your work with `npm run typecheck` and `npm test`; `npx space check` explains setup problems.
