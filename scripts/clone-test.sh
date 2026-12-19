#!/usr/bin/env bash
# clone-test — prove the COMMITTED repo state builds & passes standalone:
# fresh clone → npm ci → verify gate → e2e.
#
# Catches repo-integrity gaps the working tree hides (round-5 bug class: a
# .gitignore pattern silently excluded a source file; every local test passed
# while a fresh clone could not build). Run before releases and after any
# .gitignore / packaging change:  npm run clone-test
set -euo pipefail

SRC="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d /tmp/cdmcp-clone-XXXXXX)"
cleanup() { rm -rf "$TMP"; }
trap cleanup EXIT

echo "cloning $SRC → $TMP/repo (committed state only)"
git clone -q "$SRC" "$TMP/repo"
cd "$TMP/repo"
echo "clone at: $(git log --oneline | head -1)"

echo '--- npm ci (fresh deps from lockfile) ---'
npm ci --no-audit --no-fund >/dev/null
echo 'installed OK'

echo '--- verify gate (integrity + typecheck + build + tests + smoke) ---'
npm run verify

echo '--- e2e (115 checks against live APIs) ---'
npx tsx scripts/e2e-full.ts

echo ''
echo 'CLONE-TEST PASS — the committed repository is standalone-buildable and fully green.'