#!/usr/bin/env bash
# Build the AGPL community source and bundle its databases for offline launch.
set -euo pipefail
cd "$(dirname "$0")/.."
project=$PWD
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
postgres=pgvector/pgvector@sha256:018b4a92e634c3a5715f613dd43497e3d8028ae051be7ba6fd127bcffb0e7957
redis=redis@sha256:9341b6548cc35b64a6de0085555264336e2f570e17ecff20190bf62222f2bd64
for service in postgres redis; do
  mkdir -p "$stage/$service"
  docker run --rm -i --platform linux/amd64 --network none --entrypoint bash "${!service}" -s -- "$service" <scripts/export-service.sh | tar -xf - -C "$stage/$service"
done
cp third-party/PGVECTOR-LICENSE "$stage/postgres/licenses/"
cp third-party/REDIS-LICENSE "$stage/redis/licenses/"
revision=72f64e7b107be45e93000ee70a16098aa450dfb6
mkdir "$stage/source"
git -C "$stage/source" init -q
git -C "$stage/source" fetch -q --depth 1 https://github.com/docmost/docmost.git "$revision"
git -C "$stage/source" checkout -q --detach FETCH_HEAD
test "$(git -C "$stage/source" rev-parse HEAD)" = "$revision"
git -C "$stage/source" apply "$project/patches/dopame.patch"
npm install --silent --prefix "$stage/tools" pnpm@10.6.5 bcryptjs@3.0.3
export PATH="$stage/tools/node_modules/.bin:$PATH" NX_DAEMON=false
cd "$stage/source"
pnpm install --frozen-lockfile
# Build in dependency order. Do not run unrelated workspace targets.
pnpm --filter @docmost/editor-ext run build
pnpm --filter server run build
NODE_OPTIONS=--max-old-space-size=6144 pnpm --filter client run build
app="$stage/docmost/app"
mkdir -p "$app"/{apps/client,apps/server,packages/editor-ext} "$stage/docmost/bin"
cp -a apps/server/{dist,package.json} "$app/apps/server/"
cp -a apps/client/dist "$app/apps/client/"
# Dopame resolves ES module imports against packaged web assets. Nest still
# renders the entry document so its per-install configuration is available.
mkdir -p "$project/public"
for asset in apps/client/dist/*; do
  case "${asset##*/}" in index.html|index-template.html) continue ;; esac
  cp -a "$asset" "$project/public/"
done
cp -a packages/editor-ext/{dist,package.json} "$app/packages/editor-ext/"
cp -a package.json pnpm-lock.yaml pnpm-workspace.yaml patches .npmrc LICENSE "$app/"
cd "$app"
CI=true pnpm install --prod --frozen-lockfile --ignore-scripts
# Resolve the same hash/compare API against the portable JS implementation.
mkdir -p apps/server/node_modules
if test -L apps/server/node_modules/bcrypt; then unlink apps/server/node_modules/bcrypt; fi
cp -a "$stage/tools/node_modules/bcryptjs" apps/server/node_modules/bcrypt
node_bin=$(realpath "$(command -v node)")
cp "$node_bin" "$stage/docmost/bin/node"
cp "$(dirname "$(dirname "$node_bin")")/LICENSE" "$stage/docmost/NODE-LICENSE"
cp "$project/scripts/upstream-listen.cjs" "$stage/docmost/"
cd "$project"
mkdir -p runtime
# The static PatchELF release changes only the unpacked private ELF files on a
# system that lacks the traditional glibc interpreter path.
curl -fsSL --retry 3 https://github.com/NixOS/patchelf/releases/download/0.18.0/patchelf-0.18.0-x86_64.tar.gz -o "$stage/patchelf.tgz"
echo "ce84f2447fb7a8679e58bc54a20dc2b01b37b5802e12c57eece772a6f14bf3f0  $stage/patchelf.tgz" | sha256sum -c -
tar -xOzf "$stage/patchelf.tgz" ./bin/patchelf > runtime/patchelf
cp third-party/PATCHELF-COPYING runtime/PATCHELF-COPYING
tar -C "$stage" --sort=name --mtime=@0 --owner=0 --group=0 -cf - postgres redis docmost | gzip -1n > "$stage/runtime.tar.gz"
mv "$stage/runtime.tar.gz" runtime/runtime.tar.gz
sha256sum runtime/runtime.tar.gz |cut -d ' ' -f1 > runtime/runtime.sha256
