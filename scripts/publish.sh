#!/bin/sh
# Release to npm as `xreacher` and tag it on github.com/xreacherhq/pilot, from this computer.
# The usual way is CI: bump the version in package.json, push, then `git tag vX.Y.Z && git push
# origin vX.Y.Z` (.github/workflows/release.yml publishes it and makes the GitHub Release).
# Run in a real terminal (not piped), on a clone whose main is GitHub's main, so npm can ask
# for your 2FA in the browser:
#   sh scripts/publish.sh
#
# What a release is:
# - The version in package.json, built from GitHub's main as it is now. Bump the version and
#   push it before running this (npm takes each version once).
# - What a new install starts on: install.sh (which https://xreacher.com/install.sh redirects
#   to) installs the npm release from the first published version on, instead of building
#   main. Nothing in it needs changing.
# - Not what installs stay on: xr updates itself from main in the background (install.sh,
#   XR_SIDE), with or without a release.
# xreacher.com must serve the CLI sign-in (/pilot/device, /api/pilot/device/token): every
# install signs in there, and this script stops while it is missing.
set -eu
cd "$(dirname "$0")/.."
code=$(curl -s -o /dev/null -w '%{http_code}' https://xreacher.com/api/pilot/device/token || echo 000)
case $code in 404 | 000) echo "xreacher.com has no CLI sign-in yet ($code on /api/pilot/device/token): deploy the app first." >&2; exit 1 ;; esac
[ "$(git branch --show-current)" = main ] || { echo "Run this on main." >&2; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "Commit or stash your changes first." >&2; exit 1; }
# The release is GitHub's main, not an older or a private state of this clone.
git pull --ff-only origin main
HEAD=$(git rev-parse HEAD)
[ "$HEAD" = "$(git rev-parse FETCH_HEAD)" ] || { echo "This clone has commits GitHub's main does not: push or drop them first." >&2; exit 1; }
VERSION=$(node -p "require('./package.json').version")
if [ "$(npm view "xreacher@$VERSION" version 2>/dev/null)" = "$VERSION" ]; then echo "npm already has $VERSION: bump the version in package.json, push, and run this again." >&2; exit 1; fi

# The tests are GitHub's: every check of this exact commit must be green there (Linux, Node 22
# and 24). They are not run again here, where a difference of this computer would decide.
checks=$(curl -fsSL -H 'Accept: application/vnd.github+json' "https://api.github.com/repos/xreacherhq/pilot/commits/$HEAD/check-runs?per_page=100") ||
  { echo "Could not ask GitHub for the checks of $HEAD." >&2; exit 1; }
verdict=$(printf '%s' "$checks" | node -e '
  let s = "";
  process.stdin.on("data", (d) => (s += d)).on("end", () => {
    const runs = JSON.parse(s).check_runs || [];
    const bad = runs.filter((r) => r.conclusion !== "success").map((r) => r.name + ": " + (r.conclusion || r.status));
    console.log(!runs.length ? "none yet" : bad.length ? bad.join(", ") : "green");
  });')
[ "$verdict" = green ] || { echo "GitHub's checks for $HEAD are not all green ($verdict): https://github.com/xreacherhq/pilot/actions" >&2; exit 1; }
npm whoami >/dev/null 2>&1 || npm login --auth-type=web

# Clean install, the build (stamped with this commit: scripts/stamp.mjs), secrets, what ships.
npm ci
npm run build
grep -q "$HEAD" dist/build.json || { echo "The build is not stamped with $HEAD (dist/build.json)." >&2; exit 1; }
npm run secrets
npm pack --dry-run --ignore-scripts

# npm, from the build just made (its scripts would only build and test again).
npm publish --ignore-scripts --auth-type=web

# The tag marks what was published.
git tag -f "v$VERSION"
git push origin "v$VERSION"
echo "Done: https://www.npmjs.com/package/xreacher v$VERSION (commit $HEAD)"
echo "New installs take this release from now on; installs already out keep following main by themselves."
