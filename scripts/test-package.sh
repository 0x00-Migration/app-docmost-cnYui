#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
export ACDE_APP_DATA="$work/data" ACDE_APP_SOCKETS="$work/sockets"
mkdir -m 700 "$ACDE_APP_DATA" "$ACDE_APP_SOCKETS"
npm install --silent --prefix "$work/tools" playwright-core@1.55.0
export TEST_PLAYWRIGHT="$work/tools/node_modules/playwright-core/index.mjs"
bun --preload ./.acde/backend/acde-listen.js .acde/backend/server.js > "$work/services.log" 2>&1 &
backend=$!
cleanup() {
  kill "$backend" 2>/dev/null || true
  wait "$backend" || true
  tail -n 70 "$work/services.log"
  rm -rf -- "$work"
}
trap cleanup EXIT
node scripts/browser-smoke.mjs
