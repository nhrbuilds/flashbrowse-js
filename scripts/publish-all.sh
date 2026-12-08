#!/usr/bin/env bash
set -Eeuo pipefail

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$project_root"

registry="https://registry.npmjs.org"
version="$(node -p "require('./packages/flashbrowse/package.json').version")"
packages=(
  "@nhrbuilds/flashbrowse-linux-x64-gnu"
  "@nhrbuilds/flashbrowse-linux-arm64-gnu"
  "@nhrbuilds/flashbrowse-darwin-x64"
  "@nhrbuilds/flashbrowse-darwin-arm64"
  "@nhrbuilds/flashbrowse-win32-x64"
  "@nhrbuilds/flashbrowse"
)

if ! npm whoami --registry "$registry" >/dev/null 2>&1; then
  echo "Log in to npm with 'npm login --registry $registry' before publishing." >&2
  exit 1
fi

# The pin records which wrapper release it belongs to. Publishing a
# wrapper version against the native release of another one is a mistake this
# refuses to let through.
node scripts/check-native-pin.mjs "$version"

npm run prepare:native
npm run pack:all

for package_name in "${packages[@]}"; do
  tarball_name="nhrbuilds-${package_name#@nhrbuilds/}-${version}.tgz"
  tarball_path="./artifacts/$tarball_name"

  if [[ ! -f "$tarball_path" ]]; then
    echo "Expected package tarball was not created: $tarball_path" >&2
    exit 1
  fi

  if npm view "$package_name@$version" version --registry "$registry" >/dev/null 2>&1; then
    echo "Skipping $package_name@$version because it is already published."
    continue
  fi

  echo "Publishing $package_name@$version"
  npm publish "$tarball_path" --access public --registry "$registry"
done

echo "Published all available flashbrowse $version packages."
