# Production blockers

## Context

The production-readiness audit of 2026-12-09 found four blockers. All of them are in how a new user installs, scaffolds and deploys; the server runtime itself held up. Each fix is small and touches its own files, so steps 1–4 run in parallel. The should-fix items from the audit (make:auth open redirect, WebSocket Origin and frame limits, Observe token, `db:seed --stage` guard, `space build --app` output dir, Cloudflare asset caching) are out of scope here.

Constraints:

- Run `pnpm check` and `pnpm test` before handing back (AGENTS.md).
- Commits are one-line conventional commits, small enough to review in 2–3 minutes.
- Use pnpm, never npx.
- No step edits this plan file.

## Wave 1 (parallel)

1. **CLI loads Cloudflare code only for Cloudflare apps.** Area: `packages/spacefn/src/infra/commands/jobs.ts`, plus anything else in `src/infra` that statically imports `failed-cloudflare.ts` or another optional peer on the `space` CLI's startup path. Done when:
   - the `space` CLI starts with only `@alchemy.run/docker` installed. Check this by packing `spacefn` and installing it in a Bun-only project in `$TMPDIR`; `space --version` and `space gen` must both work;
   - `space jobs` failed-job commands still work for Cloudflare apps;
   - a test guards it.

   Status: done (90ac05c5)

2. **Every Dockerfile declares `ARG SPACE_APP`.** Area:
   - the build stage of `packages/create-spacefn/platforms/bun/configs/Dockerfile`;
   - `examples/{starter-bun,services-bun,mini-saas,mini-shopify,tailwind,lightningcss}/configs/Dockerfile`;
   - a test that every Dockerfile `src/infra/bun.ts` builds declares each `args` key.

   Done when:
   - `docker build --build-arg SPACE_APP=observe` reaches `vite build` with the value set (a minimal probe is fine if a full image can't install workspace dependencies);
   - the new test passes.

   Status: done (6ee66897, merged 5ffcf67e)

3. **A fresh clone installs before any package is built.** Area: `packages/docs/src/assets.ts` and the docs render path that resolves `spacefn-diagram/browser.js` and `diagram.css`. If needed, also `packages/diagram/package.json` exports, and `.github/workflows/ci.yml` only as a last resort. Done when, with `packages/diagram/dist` removed, `pnpm install --frozen-lockfile` exits 0 and the built site still serves the diagram script and style.

   Status: done (ee1663b8, merged 1c7585c6)

4. **Cloudflare scaffolds install and pass their own tests.** Area:
   - the Cloudflare Vite plugin in `packages/spacefn/src/infra/vite.ts`, so Vitest inlines `spacefn` (the Bun plugin already sets `noExternal`), or the scaffold's `configs/vitest.ts`;
   - `packages/create-spacefn/src/scaffold.ts`, so pnpm users get `allowBuilds: { workerd: false }` in `pnpm-workspace.yaml` (keep npm's `allowScripts`).

   Done when a Cloudflare app scaffolded from packed tarballs in `$TMPDIR` passes `pnpm install`, `typecheck`, `test` and `build`.

   Status: done (d2871355, 2c9a88e9, merged aa638507)

## Wave 2

5. **Final check:**
   - `pnpm check` and `pnpm test` on the merged branch;
   - scaffold a Bun app and a Cloudflare app from packed tarballs, and run install, typecheck, test and build in each;
   - a fresh install with `packages/diagram/dist` removed.

   Status: done (check, test, Bun and Cloudflare tarball scaffolds, fresh clone install all pass)

Landing: merge
