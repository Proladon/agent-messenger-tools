#!/usr/bin/env bash
# Pack every workspace package (pnpm rewrites workspace:* to real versions),
# then publish the tarballs with npm so trusted publishing (OIDC) is used.
# Versions already on the registry are skipped, so re-running is safe.
set -euo pipefail

cd "$(dirname "$0")/.."
out=".publish"
rm -rf "$out" && mkdir -p "$out"

packages=(shared/core shared/platforms/discord sdk-tools/pi sdk-tools/vercel cli)

# Optional: fail if the git tag (e.g. v0.2.0) does not match package versions.
if [[ -n "${RELEASE_TAG:-}" ]]; then
  for dir in "${packages[@]}"; do
    version="$(node -p "require('./$dir/package.json').version")"
    if [[ "v$version" != "$RELEASE_TAG" ]]; then
      echo "Version mismatch: $dir is $version, tag is $RELEASE_TAG" >&2
      exit 1
    fi
  done
fi

for dir in "${packages[@]}"; do
  name="$(node -p "require('./$dir/package.json').name")"
  version="$(node -p "require('./$dir/package.json').version")"
  if npm view "$name@$version" version >/dev/null 2>&1; then
    echo "skip $name@$version (already published)"
    continue
  fi
  (cd "$dir" && pnpm pack --pack-destination "$OLDPWD/$out" >/dev/null)
  tarball="$(ls "$out"/*.tgz | grep -F "$(echo "${name#@}" | tr '/' '-')-$version.tgz")"
  if [[ "${DRY_RUN:-}" == "1" ]]; then
    npm publish "$tarball" --access public --dry-run
  else
    npm publish "$tarball" --access public
  fi
done
