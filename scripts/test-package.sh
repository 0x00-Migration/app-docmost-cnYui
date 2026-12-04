#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
export ACDE_APP_DATA="$work/data" ACDE_APP_SOCKETS="$work/sockets"
mkdir -m 700 "$ACDE_APP_DATA" "$ACDE_APP_SOCKETS"
# A hard desktop logout leaves a Unix socket inode without a listener.
python3 - "$ACDE_APP_SOCKETS/docmost.sock" <<'PYTHON'
import socket, sys
with socket.socket(socket.AF_UNIX) as stale:
    stale.bind(sys.argv[1])
PYTHON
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
