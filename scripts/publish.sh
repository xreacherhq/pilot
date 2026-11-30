#!/bin/sh
# First public release. Usage: sh scripts/publish.sh <github-org> <npm-scope>
#   e.g. sh scripts/publish.sh xreacher xreacher  ->  github.com/xreacher/pilot, @xreacher/pilot
# Needs: a clean main, `npm login` done (npm whoami works), push rights on the
# GitHub org. With the gh CLI logged in, the repo is created if missing.
# REMOTE=git@github.com:<org>/pilot.git overrides the https remote.
set -eu
cd "$(dirname "$0")/.."
ORG=${1:?usage: sh scripts/publish.sh <github-org> <npm-scope>}
SCOPE=${2:?usage: sh scripts/publish.sh <github-org> <npm-scope>}
SCOPE=${SCOPE#@}
echo "$SCOPE" | grep -Eq '^[a-z0-9][a-z0-9._-]*$' || { echo "npm scope must be lowercase: $SCOPE" >&2; exit 1; }
[ "$(git branch --show-current)" = main ] || { echo "Run this on main." >&2; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "Commit or stash your changes first." >&2; exit 1; }
npm whoami >/dev/null || { echo "Run npm login first." >&2; exit 1; }

# 1. Swap the placeholders (github.com/ORG/ and @SCOPE/) for the real names.
FILES="package.json package-lock.json README.md install.sh .github/ISSUE_TEMPLATE/config.yml"
if grep -q '@SCOPE/\|github.com/ORG/' $FILES; then
  sed -i.bak -e "s#github.com/ORG/#github.com/$ORG/#g" -e "s#@SCOPE/#@$SCOPE/#g" $FILES
  for f in $FILES; do rm -f "$f.bak"; done
  git commit -qam "Publish as @$SCOPE/pilot on github.com/$ORG/pilot"
fi
! grep -n '@SCOPE/\|github.com/ORG/' $FILES || { echo "Placeholders left (above)." >&2; exit 1; }

# 2. Check: clean install, tests, secrets, what ships.
npm ci
npm test
npm run secrets
npm pack --dry-run

# 3. GitHub: repo, remote, push, tag.
if command -v gh >/dev/null 2>&1 && ! gh repo view "$ORG/pilot" >/dev/null 2>&1; then
  gh repo create "$ORG/pilot" --public --description "Open-source Claude Code for outbound and lead gen. Not affiliated with Anthropic."
fi
URL=${REMOTE:-https://github.com/$ORG/pilot.git}
git remote get-url origin >/dev/null 2>&1 && git remote set-url origin "$URL" || git remote add origin "$URL"
VERSION=$(node -p "require('./package.json').version")
git tag -f "v$VERSION"
git push -u origin main
git push origin "v$VERSION"
if command -v gh >/dev/null 2>&1; then
  gh api -X PUT "repos/$ORG/pilot/private-vulnerability-reporting" >/dev/null || echo "Turn on private vulnerability reporting in the repo's Security settings."
fi

# 4. npm (public; prepublishOnly runs the tests and the secret scan again).
npm publish
echo "Done: https://github.com/$ORG/pilot and https://www.npmjs.com/package/@$SCOPE/pilot"
echo "Now copy install.sh (with the real package name) to the app's public/install.sh, so https://xreacher.com/install.sh installs @$SCOPE/pilot."
