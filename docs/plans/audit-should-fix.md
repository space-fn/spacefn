# Audit should-fix items

## Context

Fix the seven "Should fix" items from the 2026-12-09 production-readiness audit (runtime, client, ops). The blockers landed in 683a3c52. Nice-to-have and known items are out of scope.

Constraints:

- ADR 0029: no free-form string keys in public APIs. A new per-Channel option is a typed field, not a string.
- Every fix gets a test that fails without it.
- Each step touches only its own files; `packages/spacefn/src/infra/vite.ts` is shared by steps 3 and 6, so each edits only its own function there.

## Wave 1 (parallel)

1. `make:auth` sign-in redirect: `packages/spacefn/src/infra/make/auth-templates.ts` → the generated `backTo` accepts only paths on this site (the Observe rule, `/^\/(?![/\\])[\x21-\x7e]*$/`), so `/\evil.example` and `/\t/evil.example` go home; a test runs the generated `backTo` on those inputs.
   Status: todo
2. Channel WebSocket hardening: `packages/spacefn/src/realtime/`, `src/bun/upgrade.ts`, `src/bun/http.ts`, `src/cloudflare/worker.ts` → a cross-site upgrade (Origin or Sec-Fetch-Site, the `csrf.ts` same-site rule) gets 403; frames are capped (default 64 KiB, settable per Channel) on Bun and Node; the incoming queue is bounded and a full queue closes with 1008/1009. Tests for each.
   Status: todo
3. Cloudflare asset caching: `cloudflareAssetFiles` in `packages/spacefn/src/infra/vite.ts` → `_headers` gives hashed `/assets/*` the same `public, max-age=31536000, immutable` Bun sends (`src/http/static.ts`), on top of the security headers; a test checks the file.
   Status: todo
4. Observe token in production: `packages/spacefn/src/observe/runtime.ts` → with `manifest.dev` false and no `OBSERVE_TOKEN`, Observe fails at boot with `ENV_INVALID` naming the variable; dev still boots without it. Tests for both.
   Status: todo
5. `db:seed` against a stage: `packages/spacefn/src/infra/commands/migrate.ts` → with `--stage`, `db:seed` names the target databases and asks, or needs `--yes`, like `migrate:fresh`; without a stage it runs as now. Test.
   Status: todo
6. Per-App build output: `packages/spacefn/src/infra/build.ts` (and `cli.ts`'s build hint) → in a Stack with more than one App, `space build --app <name>` writes `dist/<name>`, matching `out` in `load-infra.ts`; a one-App Stack still writes `dist/`. Test.
   Status: todo

## Wave 2

7. Final check: `pnpm check`, `pnpm test`; build starter-bun's web and observe Apps with `space build` and see both outputs side by side.
   Status: todo

Landing: merge
