#!/bin/sh
# Release to npm as `xreacher` and tag it on github.com/xreacherhq/pilot.
# Run in a real terminal (not piped), so npm can ask for your 2FA in the browser:
#   sh scripts/publish.sh
set -eu
cd "$(dirname "$0")/.."
[ "$(git branch --show-current)" = main ] || { echo "Run this on main." >&2; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "Commit or stash your changes first." >&2; exit 1; }
npm whoami >/dev/null 2>&1 || npm login --auth-type=web

# Check: clean install, tests, secrets, what ships.
npm ci
npm test
npm run secrets
npm pack --dry-run

# Tag and push (the remote must already be set; this repo pushes over SSH).
VERSION=$(node -p "require('./package.json').version")
git tag -f "v$VERSION"
git push origin main
git push origin "v$VERSION"

# npm (prepublishOnly runs the tests and the secret scan again).
npm publish --auth-type=web
echo "Done: https://www.npmjs.com/package/xreacher v$VERSION"
echo "Copy install.sh to the app's public/install.sh if it changed."
