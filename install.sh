#!/bin/sh
# Xreacher Pilot installer (macOS, Linux):  curl -fsSL https://xreacher.com/install.sh | sh
# Checks for Node 22.19+, then installs the CLI with npm (or pnpm, or bun).
# It never installs Node or uses sudo itself.
# Windows (PowerShell): npm install -g @SCOPE/pilot
set -eu

PKG="@SCOPE/pilot"

need_node() {
  cat >&2 <<EOF
$1 Xreacher Pilot needs Node 22.19 or newer. Install it one of these ways:

  macOS (Homebrew):  brew install node
  nvm:               curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash && . "\$HOME/.nvm/nvm.sh" && nvm install 24
  fnm:               curl -fsSL https://fnm.vercel.app/install | bash && fnm install 24

Then open a new terminal and run this again:
  curl -fsSL https://xreacher.com/install.sh | sh
EOF
  exit 1
}

main() {
  case $PKG in *SCOPE*) echo "Xreacher Pilot is not published yet." >&2; exit 1 ;; esac

  command -v node >/dev/null 2>&1 || need_node "Node.js is not installed."
  ver=$(node -v 2>/dev/null || true)
  ver=${ver#v}
  major=${ver%%.*}
  rest=${ver#*.}
  minor=${rest%%.*}
  case $major in '' | *[!0-9]*) major=0 ;; esac
  case $minor in '' | *[!0-9]*) minor=0 ;; esac
  if [ "$major" -lt 22 ] || { [ "$major" -eq 22 ] && [ "$minor" -lt 19 ]; }; then
    need_node "You have Node ${ver:-unknown}."
  fi

  if command -v npm >/dev/null 2>&1; then
    set -- npm install -g "$PKG"
  elif command -v pnpm >/dev/null 2>&1; then
    set -- pnpm add -g "$PKG"
  elif command -v bun >/dev/null 2>&1; then
    set -- bun add -g "$PKG"
  else
    echo "No npm, pnpm or bun found. Install Node from nodejs.org (it includes npm), then run this again." >&2
    exit 1
  fi

  echo "Installing $PKG with $1 ..."
  if ! "$@"; then
    echo >&2
    echo "Install failed. If it was a permissions error (EACCES), use Node from nvm/fnm/brew, or run: sudo $*" >&2
    exit 1
  fi

  echo
  if command -v xr >/dev/null 2>&1; then
    echo "Done. run: xr"
  else
    echo "Done. Open a new terminal (so xr is on your PATH), then run: xr"
  fi
}

main "$@"
