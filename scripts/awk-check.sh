#!/bin/sh
# The installer's sky under every awk found here: one frame at t seconds each, with
# the time it took and a checksum. The checksums must match.
#   sh scripts/awk-check.sh [t] [cols]
#   XR_ART_AMB=1 sh scripts/awk-check.sh 7.5    (after the intro, the install still running)
# Extra awks: AWKS="/path/to/bwk-awk ..." (macOS awk is BWK awk 20200816; build it
# from github.com/onetrue-awk/awk to test it on Linux).
cd "$(dirname "$0")/.." || exit 1
t=${1:-1.3} cols=${2:-120}
bin=$(mktemp -d) || exit 1
trap 'rm -rf "$bin"' EXIT
for a in gawk mawk nawk "busybox awk" ${AWKS:-}; do
  set -- $a
  command -v "$1" >/dev/null 2>&1 || continue
  printf '#!/bin/sh\nexec %s "$@"\n' "$a" >"$bin/awk"
  chmod +x "$bin/awk"
  if ! "$bin/awk" 'BEGIN { exit !(sqrt(4) == 2) }' </dev/null 2>/dev/null; then
    echo "$a: no maths, so the installer shows the plain wordmark"
    continue
  fi
  s=$(date +%s%N)
  out=$(PATH="$bin:$PATH" COLUMNS=$cols LINES=36 COLORTERM=truecolor XR_ART_AT=$t XR_ART_AMB=${XR_ART_AMB:-} sh install.sh 2>&1)
  e=$(date +%s%N)
  echo "$a: $(((e - s) / 1000000)) ms, $(printf '%s' "$out" | wc -c) bytes, md5 $(printf '%s' "$out" | md5sum | cut -c1-8)"
done
