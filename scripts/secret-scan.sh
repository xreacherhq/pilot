#!/bin/sh
# Secret scan before a push or a publish. Uses gitleaks when it is installed
# (CI always has it); else a short pattern check over the tracked files.
set -e
cd "$(dirname "$0")/.."
if command -v gitleaks >/dev/null 2>&1; then
  exec gitleaks git --redact --no-banner .
fi
echo "gitleaks not found: running the pattern check (install gitleaks for the full scan)."
PATTERN='(xrk_live_[A-Za-z0-9_-]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|sk-or-v1-[a-f0-9]{20,}|ghp_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----|mongodb(\+srv)?://[^ "]*:[^ "]*@)'
if git ls-files -z | xargs -0 grep -InE "$PATTERN" -- 2>/dev/null; then
  echo "Possible secret found (above). Remove it before pushing." >&2
  exit 1
fi
echo "No secrets found."
