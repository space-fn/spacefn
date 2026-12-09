#!/bin/bash
# Audit, check, test and publish spacefn, spacefn-diagram, spacefn-docs and create-spacefn to npm.
# Runs locally (npm login) or in .github/workflows/release-pkg.yml (OIDC).
# vscode-spacefn never goes to npm: the same workflow's vscode job
# publishes it to the VS Code Marketplace.
# Usage: pnpm run publish
# CHECKED=1 skips the audit, lint, typecheck and tests, for code CI passed already.

set -euo pipefail
cd "$(dirname "$0")/.."

# spacefn-diagram goes before spacefn-docs, which depends on it; create-spacefn goes last:
# the apps it creates install the others.
packages=(packages/spacefn packages/diagram packages/docs packages/create-spacefn)

pending=()
for dir in "${packages[@]}"; do
  release=$(node -p "const p = require('./$dir/package.json'); p.name + '@' + p.version")
  if npm view "$release" version >/dev/null 2>&1; then
    echo "$release is already published"
  else
    pending+=("$dir")
  fi
done
if [ ${#pending[@]} -eq 0 ]; then
  echo "Nothing to publish"
  exit 0
fi

if [ "${CHECKED:-}" = 1 ]; then
  echo "CI passed on this code, so the checks are skipped"
else
  # Nothing goes out with a dependency that has a known advisory, or with a type error.
  pnpm audit --prod
  pnpm lint "${packages[@]}"
  pnpm -r --filter './packages/*' --filter '!vscode-spacefn' typecheck
  # spacefn-docs' tests serve spacefn-diagram's dist/, as ci.yml builds before it tests.
  pnpm -r --filter './packages/*' --filter '!vscode-spacefn' build
  # examples.test.ts builds the examples, so it's left to pnpm test.
  pnpm -r --filter './packages/*' --filter '!vscode-spacefn' test --no-fsModuleCache --exclude '**/infra/examples.test.ts'
fi

# CI authenticates through npm trusted publishing, with no token.
[ -n "${CI:-}" ] || npm whoami >/dev/null 2>&1 || npm login

tarballs=$(mktemp -d)
trap 'rm -rf "$tarballs"' EXIT

for dir in "${pending[@]}"; do
  # pnpm packs, as npm can't resolve catalog: and workspace: versions or publishConfig's exports.
  tarball="$tarballs/${dir##*/}.tgz"
  (cd "$dir" && pnpm build && pnpm pack --out "$tarball")
  npm publish "$tarball" --access public
done
