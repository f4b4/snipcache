#!/usr/bin/env bash
# Build SnipCache for tank-ops: backend into <out>/server, SPA into <out>/dist.
set -euo pipefail
out=${1:?usage: build.sh <out-dir>}
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
cd "$here/../../../.."

pnpm install --frozen-lockfile
pnpm --filter editor build
cp -r frontend/apps/editor/dist "$out/dist"

dotnet publish backend/apps/SnipCacheEditor/SnipCacheEditor.csproj \
    --configuration Release --runtime linux-x64 --no-self-contained --output "$out/server"
cp "$here/appsettings.Production.json" "$out/server/"
rm -f "$out/server/appsettings.Development.json"
