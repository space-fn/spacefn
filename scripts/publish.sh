#!/bin/bash
# Audit, check, test and publish spacefn, spacefn-docs and create-spacefn to npm.
# Runs locally (npm login) or in .github/workflows/release-pkg.yml (OIDC).
# vscode-spacefn never goes to npm: .github/workflows/release-vscode-ext.yml
# publishes it to the VS Code Marketplace.
# Usage: pnpm run publish

set -euo pipefail
cd "$(dirname "$0")/.."

# create-spacefn goes last: the apps it creates install the other two.
packages=(packages/spacefn packages/docs packages/create-spacefn)

# Nothing goes out with a dependency that has a known advisory, or with a type error.
pnpm audit --prod
pnpm lint "${packages[@]}"
pnpm -r --filter './packages/*' --filter '!vscode-spacefn' typecheck
# examples.test.ts builds the examples, so it's left to pnpm test.
pnpm -r --filter './packages/*' --filter '!vscode-spacefn' test --no-fsModuleCache --exclude '**/infra/examples.test.ts'

# CI authenticates through npm trusted publishing, with no token.
[ -n "${CI:-}" ] || npm whoami >/dev/null 2>&1 || npm login

tarballs=$(mktemp -d)
trap 'rm -rf "$tarballs"' EXIT

for dir in "${packages[@]}"; do
  release=$(node -p "const p = require('./$dir/package.json'); p.name + '@' + p.version")
  if npm view "$release" version >/dev/null 2>&1; then
    echo "$release is already published"
    continue
  fi
  # pnpm packs, as npm can't resolve catalog: and workspace: versions or publishConfig's exports.
  tarball="$tarballs/${dir##*/}.tgz"
  (cd "$dir" && pnpm build && pnpm pack --out "$tarball")
  npm publish "$tarball" --access public
done
