#!/bin/sh
# Release to npm as `xreacher` and tag it on github.com/xreacherhq/pilot.
# Run in a real terminal (not piped), so npm can ask for your 2FA in the browser:
#   sh scripts/publish.sh
#
# Launch day, in this order:
# 1. xreacher.com serves the CLI sign-in (/pilot/device, /api/pilot/device/token). Every npm
#    install signs in there; this script stops while it is missing.
# 2. This script. Publishing any version but 0.0.1 switches install.sh from building main
#    on GitHub to the npm release (its PLACEHOLDER check); nothing else to change in it.
# 3. Copy install.sh to the app's public/install.sh (https://xreacher.com/install.sh).
set -eu
cd "$(dirname "$0")/.."
code=$(curl -s -o /dev/null -w '%{http_code}' https://xreacher.com/api/pilot/device/token || echo 000)
case $code in 404 | 000) echo "xreacher.com has no CLI sign-in yet ($code on /api/pilot/device/token): deploy the app first." >&2; exit 1 ;; esac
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
