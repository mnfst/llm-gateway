#!/usr/bin/env bash

# Publishes the built CLI (packages/cli) to npm under the name given as $1.
#
# The CLI ships under two names: `manifest`, and `mnfst-gateway-cli`, the name
# it had before, so that installs of the former name keep getting updates. The
# workspace keeps the former name because `packages/manifest` is already the
# workspace called `manifest`, and npm refuses two workspaces with one name.
#
# So the tarball is packed from the workspace, unpacked outside the repository
# (where no workspace root applies), renamed, and published from there. The
# scripts are skipped: the package is already built, and its sources are not in
# the tarball.
#
# `--tag latest` is explicit on purpose: `manifest` carries older, higher
# versions (up to 7.4.0) from the package that had the name before, and npm
# refuses to move `latest` to a lower version unless the tag is named.
#
# Usage: publish-cli-as.sh <name>      (DRY_RUN=true uploads nothing)

set -euo pipefail

NAME=${1:?Usage: publish-cli-as.sh <npm package name>}
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT

npm pack --workspace=packages/cli --pack-destination "$STAGE" --ignore-scripts >/dev/null
tar -xzf "$STAGE"/*.tgz -C "$STAGE"
cd "$STAGE/package"
npm pkg set name="$NAME"

if [ "${DRY_RUN:-false}" = "true" ]; then
  npm publish --ignore-scripts --tag latest --dry-run
else
  npm publish --ignore-scripts --tag latest
fi
