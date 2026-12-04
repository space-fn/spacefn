# Notes for coding agents

This is a spacefn app, on Effect 4. spacefn's docs (`content/`) and example apps (`examples/`) for the installed version are in `node_modules/spacefn-docs/`: read them before guessing an API.

- `app/` wires the runtime: routes, pages, jobs and the entry. A page holds its view; its logic comes from `modules/` and `lib/`.
- A feature's logic, queries, commands and tests go in `modules/<feature>/`. Its `api.ts` declares the queries and commands, and the browser imports it, so it imports only `effect`; `api.server.ts` beside it implements them on the server. Code shared by features (UI kit, design tokens, helpers) goes in `lib/`, which doesn't import `modules/`.
- `.space/` is generated: never edit it. After adding, removing or renaming a file in `app/`, run `npx space gen` (`npm run dev` does it on its own).
- `infra/` declares the Resources (env variables, databases, queues, crons) and, in `infra/app.ts`, the Stack. An App gets only what its `uses` lists; `tsc` says what's missing. Deploys import `infra/`, so it imports only `spacefn` and `effect`.
- Check your work with `npm run typecheck` and `npm test`; `npx space doctor` explains setup problems.
