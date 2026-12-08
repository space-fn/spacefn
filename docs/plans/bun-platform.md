# Plan: bun-platform

## Context

Make Cloudflare and Bun the only Platforms, as ADR 0033 records; the glossary's **Platform**, **State database** and **Telemetry store** are the target words. Database sets (ADR 0034) are a later, separate plan.

Settled defaults:

- Neon provisioning goes on both Platforms. On Cloudflare the `postgres` driver always sits behind a Hyperdrive connection made from `DB_<NAME>_URL`. Neon is a raw Alchemy resource an App can `bind`, which the docs show.
- create-spacefn keeps `--platform node` as an alias of `bun` for one release.
- The SES Mailer and sigv4 stay: they are providers, not a Platform.
- The CLI and Vite tooling stay on Node.

Constraints: `pnpm check` and `pnpm test` pass after each step. Small one-line conventional commits. ADR 0029 (no string-keyed APIs) holds for new options.

## Wave 1

1. Remove the AWS Lambda Platform: `src/aws/`, `src/infra/aws*.ts`, `failed-aws.ts`, `lambda-dir.ts`, their tests, the `./aws` exports and AWS-only deps, `examples/services-aws`, `5-deployment/3-aws.md` and AWS mentions across the docs. → check, test and build pass; `git grep` finds no AWS Platform. Status: done (e68a89a9)

## Wave 2

2. Rename the Node Platform to Bun: `spacefn/node` → `spacefn/bun` (and `/runtime`), Bun the only runtime, examples, create-spacefn (`--platform bun`, `node` an alias), `5-deployment/2-node.md` → `2-bun.md`, release workflow. → starter-bun builds; tests pass. Status: done (30a78d15)

## Wave 3 (parallel)

3. Drop Neon provisioning: remove the `neon` driver and `infra/neon.ts`; Cloudflare's `postgres` driver goes through Hyperdrive from `DB_<NAME>_URL`; database docs show binding a Neon project. → tests pass. Status: done (f35b862b)
4. arm64 CI: a workflow job that builds starter-bun's image for `linux/arm64`. → the workflow is valid and the build works with buildx. Status: done (3cc4e04b)

## Wave 4 (one after another: each edits `infra/bun.ts`)

5. Observe on Bun stores telemetry in SQLite by default; ClickHouse is opt-in. → tests pass. Status: done (85ae806b)
6. `Bun({ context, platform })`: deploy through a Docker context (`ssh://`) and build for `linux/arm64`; docs show a Raspberry Pi deploy. → unit test and docs. Status: done (3930996d)
7. Opt-in Caddy container for HTTPS; ports stay on `127.0.0.1` by default. → unit test and docs. Status: done (368ba348)

## Wave 5

8. Final check: `pnpm check`, `pnpm test`, every package builds, CHANGELOG "Unreleased" lists the breaking changes. Status: done (f27e7b30)

Landing: merge

Landed: merged into main as 0e946831.
