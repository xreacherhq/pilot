#!/bin/sh
# Xreacher Pilot installer (macOS, Linux):
#
#   curl -fsSL https://raw.githubusercontent.com/xreacherhq/pilot/main/install.sh | sh
#
# (https://xreacher.com/install.sh serves a copy of this file.)
# Checks for Node 22.19+, then installs the CLI with npm (or pnpm, or bun) while
# a sky plays: stars are leads, they link up around the XREACHER wordmark in two
# seconds, then messages keep running along the links and some leads answer until
# the install is done. It never installs Node and never uses sudo: when npm's cache
# or its global folder belongs to root (an old `sudo npm`, or Node from the macOS
# pkg / a distro), it uses a cache and a folder (~/.local) of the user's own.
# A piped script can't change the PATH of the terminal that ran it, so when xr's
# folder is not on it, xr and xreacher are linked into a folder that is; only when
# there is none does the PATH line go into the shell's profile. In a real terminal
# Pilot then starts by itself (not with XR_NO_START=1, CI or without a terminal).
# Windows (PowerShell): npm install -g xreacher
#
# Until the npm release (npm still holds the 0.0.1 placeholder), or with
# XR_CHANNEL=dev, it builds main from GitHub. It never installs the placeholder.
# A build from GitHub is stamped with main's commit (dist/build.json): `xr version`
# shows it, and xr keeps itself current from it. Once a day xr runs this script in the
# background (XR_SIDE=1): a newer main is built next to the install, in
# ~/.xreacher/builds, and xr runs that from its next start.
#
# Plain text when NO_COLOR is set, TERM=dumb or the output is not a terminal.
# No animation with XREACHER_NO_ANIM=1 or CI; any key skips it. Nothing here
# reads the script's own stdin (keys come from /dev/tty), and main runs on the
# last line, so a download cut short runs nothing.
set -u

PKG=xreacher
REPO=xreacherhq/pilot
PLACEHOLDER=0.0.1
INSTALL_URL=https://raw.githubusercontent.com/$REPO/main/install.sh

# Colours: name:r;g;b:256-index. The same values as src/cli/splash.ts (keep both in step).
PAL_DARK='dust:59;81;97:239 dust2:126;152;170:110 deep:20;80;110:24 edge:26;122;168:31 edgeHi:42;155;208:32 node:58;141;184:67 blue:0;174;239:39 ice:143;227;255:117 white:242;251;255:231 mint:92;242;193:85 text:213;226;234:253 muted:129;147;161:245 dim:85;103;122:240 red:255;107;107:203 w0:181;238;255:159 w1:79;203;247:45 w2:0;174;239:39 w3:7;134;192:31'
PAL_LIGHT='dust:180;195;206:250 dust2:140;162;178:109 deep:178;210;228:153 edge:142;193;219:110 edgeHi:58;159;214:74 blue:0;150;214:32 ice:0;119;182:31 white:0;63;99:23 mint:14;159;110:35 text:28;43;54:235 muted:91;107;120:242 dim:134;150;163:246 w0:0;163;224:38 w1:0;140;200:32 w2:0;116;173:31 w3:0;91;135:24'

# ── What can this terminal do? ──────────────────────────────────────────────────────
setup() {
  ESC=$(printf '\033')
  pid= log= src= tty_saved= cache_tmp= own_prefix= prefix_note= bin= linked= now= ver= sha= tgz= relinked= older=
  tty=0
  [ -t 1 ] && tty=1
  color=none
  if [ "$tty" = 1 ] && [ -z "${NO_COLOR:-}" ] && [ "${TERM:-dumb}" != dumb ]; then
    case ${COLORTERM:-} in truecolor | 24bit | TRUECOLOR | 24BIT) color=24 ;; *) color=256 ;; esac
  fi
  # Braces: without a terminal (CI, Docker) the shell's own "cannot open /dev/tty" goes nowhere too.
  size=$( { stty size </dev/tty; } 2>/dev/null) || size=
  rows=${size% *} cols=${size#* }
  # A size of 0 (serial consoles, some docker/kubectl exec) or nonsense counts as unknown.
  pos "$rows" && pos "$cols" || rows=${LINES:-} cols=${COLUMNS:-}
  pos "$rows" || rows=24
  pos "$cols" || cols=80
  if [ -n "${XR_ART_AT:-}" ]; then # one frame of the sky, for scripts/awk-check.sh
    case ${COLORTERM:-} in truecolor | 24bit) color=24 ;; *) color=256 ;; esac
    rows=${LINES:-36} cols=${COLUMNS:-120}
  fi
  # ●•✦◆· are two cells wide in Chinese, Japanese and Korean locales: those get the narrow layout.
  narrow=0
  case ${LC_ALL:-${LC_CTYPE:-${LANG:-}}} in ja* | zh* | ko*) narrow=1 ;; esac
  [ "$cols" -lt 60 ] && narrow=1
  # A light background (COLORFGBG's last field 7 or 9-15): highlights get darker, not lighter.
  pal=$PAL_DARK
  case ${COLORFGBG:-} in *\;7 | *\;9 | *\;1[0-5]) pal="$PAL_DARK $PAL_LIGHT" ;; esac
  tones
  # The sky is up to 140 wide and centred; text below starts under the wordmark's left edge.
  W=$((cols - 2))
  [ "$W" -gt 140 ] && W=140
  pad=$(((cols - W) / 2))
  if [ "$tty" = 0 ]; then left=0; elif [ "$narrow" = 1 ]; then left=2; else left=$((pad + (W - 55) / 2)); fi
  L=
  i=0
  while [ "$i" -lt "$left" ]; do L="$L " i=$((i + 1)); done
  tick=0.08
  sleep 0.01 2>/dev/null || tick=1
}

pos() { case $1 in '' | *[!0-9]*) return 1 ;; esac; [ "$1" -gt 0 ]; }

# The escapes for the palette. Body text keeps the terminal's own colour (readable on any background).
tones() {
  if [ "$color" != none ]; then
    BLUE=$(tone blue) BLUEB=$(tone blue b) ICE=$(tone ice) ICEB=$(tone ice b) WHITE=$(tone white) MINT=$(tone mint)
    TEXT= TEXTB="$ESC[1m" MUTED=$(tone muted) DIM=$(tone dim) DEEP=$(tone deep) EDGE=$(tone edge)
    EDGEHI=$(tone edgeHi) NODE=$(tone node) RED=$(tone red) W0=$(tone w0 b) W1=$(tone w1 b) W2=$(tone w2 b) W3=$(tone w3 b)
    RST="$ESC[0m"
    # The pill keeps Xreacher blue with ink text in both palettes.
    if [ "$color" = 24 ]; then PILL="$ESC[1;38;2;3;20;29;48;2;0;174;239m"; else PILL="$ESC[1;38;5;16;48;5;39m"; fi
  else
    BLUE= BLUEB= ICE= ICEB= WHITE= MINT= TEXT= TEXTB= MUTED= DIM= DEEP= EDGE= EDGEHI= NODE= RED= W0= W1= W2= W3= RST= PILL=
  fi
}

# Without COLORFGBG, ask the terminal for its background (OSC 11; most answer within
# a few ms). Light: the light palette. Needs the tty in -icanon mode; a late answer
# is drained with the keys at the end.
light_bg() {
  [ -z "${COLORFGBG:-}" ] && [ "${TERM:-}" != linux ] || return 1
  printf '%s]11;?%s\\' "$ESC" "$ESC" >/dev/tty 2>/dev/null || return 1
  stty min 0 time 2 2>/dev/null </dev/tty # up to 0.2 s
  r=$(dd bs=64 count=1 2>/dev/null </dev/tty)
  stty min 0 time 0 2>/dev/null </dev/tty
  case $r in *rgb:*/*/*) ;; *) return 1 ;; esac
  r=${r#*rgb:} g=${r#*/} b=${g#*/}
  r=${r%%/*} g=${g%%/*}
  r=$(printf '%.2s' "$r") g=$(printf '%.2s' "$g") b=$(printf '%.2s' "$b")
  case $r$g$b in *[!0-9a-fA-F]*) return 1 ;; esac
  [ $((0x$r * 299 + 0x$g * 587 + 0x$b * 114)) -gt 128000 ]
}

# Keys typed during the install (and a late terminal answer) never reach the shell afterwards.
drain() {
  while [ -n "$(dd bs=256 count=1 2>/dev/null </dev/tty)" ]; do :; done
}

# tone name [b]: the escape for a palette colour (the last entry for a name wins).
tone() {
  v=
  for kv in $pal; do case $kv in "$1":*) v=${kv#*:} ;; esac; done
  if [ "$color" = 24 ]; then printf '%s[%s38;2;%sm' "$ESC" "${2:+1;}" "${v%:*}"; else printf '%s[%s38;5;%sm' "$ESC" "${2:+1;}" "${v##*:}"; fi
}

cleanup() {
  if [ -n "$tty_saved" ]; then stty "$tty_saved" 2>/dev/null </dev/tty; tty_saved=; fi
  if [ "$color" != none ]; then printf '%s[0m%s[?25h' "$ESC" "$ESC"; fi
  # The job stops its own npm (see preview) before it ends: wait for that, then clear up.
  if [ -n "$pid" ]; then kill "$pid" 2>/dev/null && wait "$pid" 2>/dev/null; pid=; fi
  if [ -n "$log" ]; then rm -f "$log"; log=; fi
  if [ -n "$src" ]; then rm -rf "$src"; src=; fi
  if [ -n "$cache_tmp" ]; then rm -rf "$cache_tmp"; cache_tmp=; fi
}

# ── The sky: the same scene as src/cli/splash.ts, in portable awk (BEGIN only, reads no input) ──
# POSIX awk only: no bit operations, at most 50 parameters per function (macOS awk), and
# brackets around ?: inside printf (macOS awk reads a bare < as a redirect).
art() {
  BRL='⠀ ⠁ ⠂ ⠃ ⠄ ⠅ ⠆ ⠇ ⠈ ⠉ ⠊ ⠋ ⠌ ⠍ ⠎ ⠏ ⠐ ⠑ ⠒ ⠓ ⠔ ⠕ ⠖ ⠗ ⠘ ⠙ ⠚ ⠛ ⠜ ⠝ ⠞ ⠟ ⠠ ⠡ ⠢ ⠣ ⠤ ⠥ ⠦ ⠧ ⠨ ⠩ ⠪ ⠫ ⠬ ⠭ ⠮ ⠯ ⠰ ⠱ ⠲ ⠳ ⠴ ⠵ ⠶ ⠷ ⠸ ⠹ ⠺ ⠻ ⠼ ⠽ ⠾ ⠿ ⡀ ⡁ ⡂ ⡃ ⡄ ⡅ ⡆ ⡇ ⡈ ⡉ ⡊ ⡋ ⡌ ⡍ ⡎ ⡏ ⡐ ⡑ ⡒ ⡓ ⡔ ⡕ ⡖ ⡗ ⡘ ⡙ ⡚ ⡛ ⡜ ⡝ ⡞ ⡟ ⡠ ⡡ ⡢ ⡣ ⡤ ⡥ ⡦ ⡧ ⡨ ⡩ ⡪ ⡫ ⡬ ⡭ ⡮ ⡯ ⡰ ⡱ ⡲ ⡳ ⡴ ⡵ ⡶ ⡷ ⡸ ⡹ ⡺ ⡻ ⡼ ⡽ ⡾ ⡿ ⢀ ⢁ ⢂ ⢃ ⢄ ⢅ ⢆ ⢇ ⢈ ⢉ ⢊ ⢋ ⢌ ⢍ ⢎ ⢏ ⢐ ⢑ ⢒ ⢓ ⢔ ⢕ ⢖ ⢗ ⢘ ⢙ ⢚ ⢛ ⢜ ⢝ ⢞ ⢟ ⢠ ⢡ ⢢ ⢣ ⢤ ⢥ ⢦ ⢧ ⢨ ⢩ ⢪ ⢫ ⢬ ⢭ ⢮ ⢯ ⢰ ⢱ ⢲ ⢳ ⢴ ⢵ ⢶ ⢷ ⢸ ⢹ ⢺ ⢻ ⢼ ⢽ ⢾ ⢿ ⣀ ⣁ ⣂ ⣃ ⣄ ⣅ ⣆ ⣇ ⣈ ⣉ ⣊ ⣋ ⣌ ⣍ ⣎ ⣏ ⣐ ⣑ ⣒ ⣓ ⣔ ⣕ ⣖ ⣗ ⣘ ⣙ ⣚ ⣛ ⣜ ⣝ ⣞ ⣟ ⣠ ⣡ ⣢ ⣣ ⣤ ⣥ ⣦ ⣧ ⣨ ⣩ ⣪ ⣫ ⣬ ⣭ ⣮ ⣯ ⣰ ⣱ ⣲ ⣳ ⣴ ⣵ ⣶ ⣷ ⣸ ⣹ ⣺ ⣻ ⣼ ⣽ ⣾ ⣿'
  SKY='
function floor(x) { return x == int(x) ? x : (x < 0 ? int(x) - 1 : int(x)) }
function round(x) { return floor(x + 0.5) }
function abs(x) { return x < 0 ? -x : x }
function max(a, b) { return a > b ? a : b }
function sgn(x) { return x > 0 ? 1 : (x < 0 ? -1 : 0) }
function rnd() { S = (S * 48271) % 2147483647; return S / 2147483647 }
function c01(x) { return x < 0 ? 0 : (x > 1 ? 1 : x) }
function ease(x) { x = 1 - c01(x); return 1 - x * x * x }
function bor(a, b,   r, p, i) { r = 0; p = 1; for (i = 0; i < 8; i++) { if (int(a / p) % 2 || int(b / p) % 2) r += p; p *= 2 } return r }
function blocked(c, r) {
  if (c < 0 || c >= W || r < 0 || r >= H) return 1
  return c >= BX0 && c <= BX1 && ((r >= BY0 && r <= BY1) || r == SUBY)
}
function crosses(a, b,   n, i, dx, dy) {
  dx = PX[b] - PX[a]; dy = PY[b] - PY[a]; n = max(abs(dx), abs(dy)); if (!n) return 1
  for (i = 0; i <= n; i++) if (blocked(int(round(PX[a] + dx * i / n) / 2), int(round(PY[a] + dy * i / n) / 4))) return 1
  return 0
}
function addedge(a, b, tree) { NE++; EA[NE] = a; EB[NE] = b; EL[NE] = DI[a, b]; ET[NE] = tree; HAS[a, b] = HAS[b, a] = 1; ED[NE] = 0; EG[NE] = -1; LINKED[a] = LINKED[b] = 1 }
function dep(p, d) { return PDEP[p] < 0 ? d : PDEP[p] }
function put(c, r, g, k, b) { if (c >= 0 && c < W && r >= 0 && r < H) { G[r, c] = g; K[r, c] = k (b ? "+" : "") } }
function mark(e, j, col,   k) {
  k = ER[e, j] * W + EC[e, j]
  MK[k] = bor(MK[k], RANK[col] >= 3 ? ELIT[e, j] : ECALM[e, j])
  if (RANK[col] > RANK[TN[k]]) TN[k] = col
}

# A message on link e, head dots along it (back: from the far end), coloured hot then cool.
# Returns the cell at its front.
function pulse(e, head, back, hot, cool,   j, d, col, front) {
  front = 0
  for (j = 1; j <= EN[e]; j++) {
    d = head - (back ? 1 - EP[e, j] : EP[e, j]) * EL[e]
    col = d < 0 ? "" : (d < 5 ? hot : (d < 12 ? cool : (d < 20 ? "edgeHi" : "")))
    if (col != "") mark(e, j, col)
    if (d >= 0 && (!back || !front)) front = j
  }
  return front
}

# The wordmark glint: where it is at t (-99: none). Once in the intro, then every 6 s.
function glint(t, still,   u) {
  if (!still && t > 1.95 && t < 2.35) return (t - 1.95) / 0.4 * (WW + 12) - 6
  if (AMB && t > TEND + 3) { u = t - TEND - 3; u -= 6 * int(u / 6); if (u < 0.4) return u / 0.4 * (WW + 12) - 6 }
  return -99
}

function frame(t,   still, r, c, i, e, j, p, age, tw, g, settled, col, head, d, front, nh, k, since, ch, sx, gl, shown, u, v, n, back, o) {
  still = t >= TEND && !AMB
  for (r = 0; r < H; r++) for (c = 0; c < W; c++) { G[r, c] = " "; K[r, c] = "" }
  split("", MK); split("", TN)
  for (i = 1; i <= ND; i++) {
    age = t - DB[i]; if (age < 0) continue
    c = DC[i] + round(DD[i] * (1 - ease(t / 1.6)))
    if (blocked(c, DR[i])) continue
    tw = still ? DN[i] : (sin(t * 7 + DP[i]) > 0.75 || DN[i])
    put(c, DR[i], DN[i] ? "∙" : "·", age < 0.12 || !tw ? "dust" : "dust2")
  }
  for (e = 1; e <= NE; e++) {
    if (t < EG[e]) continue
    g = c01((t - EG[e]) / (EGN[e] - EG[e]))
    settled = still ? (EPU[e] ? "edge" : "deep") : (g < 1 ? "edge" : (EPU[e] && t > PHIT[ED[e]] ? "edge" : "deep"))
    for (j = 1; j <= EN[e]; j++) {
      if (EP[e, j] > g) break
      mark(e, j, g < 1 ? (EP[e, j] > g - 0.15 ? "ice" : "edgeHi") : settled)
    }
  }
  nh = 0
  if (!still) for (p = 1; p <= NPU; p++) {
    if (t < PUS[p] || t > PUT[p] + 0.25) continue
    e = PUE[p]; head = (t - PUS[p]) / (PUT[p] - PUS[p]) * EL[e]; front = 0
    for (j = 1; j <= EN[e]; j++) {
      d = head - EP[e, j] * EL[e]
      col = d < 0 ? "" : (d < 5 ? "ice" : (d < 12 ? "blue" : (d < 20 ? "edgeHi" : "")))
      if (col != "") mark(e, j, col)
      if (d >= 0 && t <= PUT[p]) front = j
    }
    if (front) { nh++; HC[nh] = EC[e, front]; HR[nh] = ER[e, front]; HK[nh] = "white" }
  }
  # After the intro, while the install runs: a message now and then on each link it lit,
  # out to the lead (it flares), and on some links a reply back (mint).
  split("", FLS); split("", FLK)
  if (AMB && t > TEND) for (e = 1; e <= NE; e++) {
    if (!PER[e]) continue
    v = t - TEND - PH[e]; if (v < 0) continue
    n = int(v / PER[e]); v -= n * PER[e]
    if (v > TRV[e] + 0.5) continue
    back = RPL[e] && n % 2
    o = ED[e] == EA[e] ? EB[e] : EA[e]
    front = pulse(e, v / TRV[e] * EL[e], back, back ? "mint" : "ice", back ? "mint" : "blue")
    if (front && v <= TRV[e]) { nh++; HC[nh] = EC[e, front]; HR[nh] = ER[e, front]; HK[nh] = back ? "mint" : "white" }
    if (v > TRV[e]) { p = back ? ED[e] : o; FLS[p] = v - TRV[e]; FLK[p] = back ? "mint" : "out" }
  }
  for (k in MK) put(k % W, int(k / W), BR[MK[k] + 1], TN[k])
  for (i = 1; i <= nh; i++) put(HC[i], HR[i], "•", HK[i])
  for (p = 1; p <= NP; p++) {
    if (PPORT[p]) { if (t >= PB[p] && LINKED[p]) put(PC[p], PR[p], "◆", (p in FLS) ? (FLK[p] == "mint" ? "mint" : "ice") : (t >= PHIT[p] ? "blue" : "edgeHi")); continue } # a port with no lead on its side stays hidden
    age = t - PB[p]; if (age < 0) continue
    sx = sgn(PC[p] - W / 2); if (!sx) sx = 1
    c = PC[p] + round(sx * 4 * (1 - ease(age / 0.5)))
    since = t - PHIT[p]; ch = "•"; col = "node"
    if (age < 0.1) { ch = "·"; col = "dust" } else if (age < 0.22) { ch = "∙"; col = "dust2" }
    if (since >= 0) {
      if (since < 0.12) { ch = "✦"; col = "white" } else if (since < 0.26) { ch = "✦"; col = "ice" } else { ch = "●"; col = "blue" }
      if (PREP[p] && since > 0.38) { ch = since < 0.62 && !still ? "✦" : "●"; col = "mint" }
    }
    if (p in FLS) { u = FLS[p]; ch = "✦"; col = FLK[p] == "mint" ? (u < 0.15 ? "white" : "mint") : (u < 0.12 ? "white" : (u < 0.3 ? "ice" : "blue")) }
    put(c, PR[p], ch, col)
  }
  gl = glint(t, still)
  for (r = 0; r < 4; r++) for (c = 0; c < WW; c++) {
    if (WG[r, c] == "") continue
    age = t - (0.3 + 0.5 * c / WW); if (age < 0) continue
    col = age < 0.05 ? "white" : (age < 0.14 ? "ice" : "w" r)
    if (abs(c + r * 1.5 - gl) < 1.6) col = "white"
    put(WMX + c, WMY + r, WG[r, c], col, 1)
  }
  shown = floor(max(0, t - 0.9) * 70)
  for (i = 0; i < shown && i < length(SUBL); i++) put(WMX + i, SUBY, substr(SUBL, i + 1, 1), "muted")
  for (i = 0; i < shown - 8 && i < length(SUBR); i++) put(WMX + WW - length(SUBR) + i, SUBY, substr(SUBR, i + 1, 1), "ice", 1)
}

# The progress line under the sky, as progress() draws it in the shell: a link with a
# message running along it, the label, the seconds so far.
function status(   s, j, d, pos) {
  pos = SI++ % (N + 4); s = LPADS SG["blue"] "•"
  for (j = 0; j < N; j++) { d = pos - j; s = s (d == 0 ? SG["white"] "●" : (d == 1 ? SG["ice"] "•" : (d == 2 ? SG["edgeHi"] "∙" : SG["deep"] "·"))) }
  s = s (pos == N ? SG["white"] "✦" : (pos == N + 1 ? SG["ice"] "✦" : SG["node"] "•"))
  return s "\033[0m " LAB "  " SG["dim"] (NOW - START) "s\033[0m"
}

function emit(first,   r, c, s, cur, k) {
  printf "%s", "\033[?2026h" (first ? "" : "\r\033[" (H + EXTRA - 1) "A")
  for (r = 0; r < H; r++) {
    s = (r ? "\033[1B" : "") "\r" PADS; cur = ""
    for (c = 0; c < W; c++) {
      k = K[r, c]
      if (k != cur) { s = s "\033[0m" SG[k]; cur = k }
      s = s G[r, c]
    }
    printf "%s", s "\033[0m\033[K"
  }
  # While installing: a blank row, the Node line, the progress line (empty once it stops).
  if (EXTRA) printf "%s", "\033[1B\r\033[K\033[1B\r" OKLINE "\033[1B\r" (STAT ? status() : "") "\033[K"
  printf "%s", "\033[?2026l"
}

BEGIN {
  S = 20261130; INF = 1e9; TEND = 2.45; split(BRL, BR, " ")
  split("1 8 2 16 4 32 64 128", bb, " "); for (j = 0; j < 8; j++) BIT[int(j / 2), j % 2] = bb[j + 1] # braille dot bits [sub-row, sub-col]
  split("deep edge edgeHi blue ice mint white", rk, " "); for (i = 1; i <= 7; i++) RANK[rk[i]] = i
  RANK["mint"] = RANK["ice"]; RANK["white"] = 6
  n = split(PAL, pl, " ") # later entries win: the light palette is appended
  for (i = 1; i <= n; i++) {
    split(pl[i], qq, ":")
    SG[qq[1]] = MODE == "24" ? "\033[38;2;" qq[2] "m" : "\033[38;5;" qq[3] "m"
    SG[qq[1] "+"] = MODE == "24" ? "\033[1;38;2;" qq[2] "m" : "\033[1;38;5;" qq[3] "m"
  }
  PADS = ""; for (i = 0; i < PAD; i++) PADS = PADS " "

  # Wordmark: 6x8 pixel letters, drawn with half blocks.
  F["X"] = "##..##|##..##|.####.|..##..|..##..|.####.|##..##|##..##"
  F["R"] = "#####.|##..##|##..##|#####.|##.##.|##..##|##..##|##..##"
  F["E"] = "######|##....|##....|#####.|##....|##....|##....|######"
  F["A"] = ".####.|##..##|##..##|######|##..##|##..##|##..##|##..##"
  F["C"] = ".#####|##....|##....|##....|##....|##....|##....|.#####"
  F["H"] = "##..##|##..##|##..##|######|##..##|##..##|##..##|##..##"
  WORD = "XREACHER"; WW = 55
  for (i = 1; i <= 8; i++) {
    split(F[substr(WORD, i, 1)], px, "|")
    for (r = 0; r < 4; r++) for (c = 0; c < 6; c++) {
      tp = substr(px[2 * r + 1], c + 1, 1) == "#"; bt = substr(px[2 * r + 2], c + 1, 1) == "#"
      WG[r, (i - 1) * 7 + c] = tp && bt ? "█" : (tp ? "▀" : (bt ? "▄" : ""))
    }
  }
  SUBL = "open-source outbound agent"; SUBR = "P I L O T"
  WMX = int((W - WW) / 2); WMY = H < 11 ? 2 : 3; SUBY = WMY + (H < 11 ? 4 : 5); PADY = H < 11 ? 0 : 1
  BX0 = WMX - 2; BX1 = WMX + WW + 1; BY0 = WMY - PADY; BY1 = WMY + 3 + PADY
  free = 0; for (r = 0; r < H; r++) for (c = 0; c < W; c++) if (!blocked(c, r)) free++

  # Ports (where the network plugs into the wordmark), then leads by dart throwing.
  NP = 0
  if (WMX - 3 >= 1) { NP++; PC[NP] = WMX - 3; PR[NP] = WMY + 1 }
  if (WMX + WW + 2 < W - 1) { NP++; PC[NP] = WMX + WW + 2; PR[NP] = WMY + 2 }
  for (p = 1; p <= NP; p++) { PPORT[p] = 1; PX[p] = 2 * PC[p] + 1; PY[p] = 4 * PR[p] + 2; PB[p] = 0.25 }
  P = NP
  want = round(free / 38); if (want < 4) want = 4
  for (k = 0; NP - P < want && k < want * 80; k++) {
    c = 3 + int(rnd() * (W - 6)); r = int(rnd() * H)
    if (blocked(c, r)) continue
    x = 2 * c + 1; y = 4 * r + 2; ok = 1; flat = 0
    for (j = 1; j <= NP; j++) if (sqrt((PX[j] - x) ^ 2 + (PY[j] - y) ^ 2) < 15) ok = 0
    if (!ok) continue
    for (j = P + 1; j <= NP; j++) if ((PR[j] == r && abs(PC[j] - c) < 26) || (abs(PC[j] - c) < 3 && abs(PR[j] - r) < 8)) flat = 1
    if (flat && rnd() < 0.92) continue
    NP++; PC[NP] = c; PR[NP] = r; PX[NP] = x; PY[NP] = y; PB[NP] = 0.1 + rnd() * 0.45; PREP[NP] = rnd() < 0.2
  }
  for (a = 1; a <= NP; a++) { NODECELL[PC[a], PR[a]] = 1; for (b = a + 1; b <= NP; b++) {
    DI[a, b] = DI[b, a] = sqrt((PX[b] - PX[a]) ^ 2 + (PY[b] - PY[a]) ^ 2); CR[a, b] = CR[b, a] = crosses(a, b) } }

  # Links: each port to its two nearest on its side, then a minimum spanning tree;
  # leads walled off by the wordmark start their own tree (a relay).
  NE = 0; nroot = 0; left = NP - P
  for (p = 1; p <= P; p++) {
    IN[p] = 1; ROOT[++nroot] = p; side = PC[p] < W / 2 ? -1 : 1
    for (pick = 0; pick < 2; pick++) {
      best = 0
      for (i = P + 1; i <= NP; i++) if (!IN[i] && sgn(PC[i] - PC[p]) == side && !CR[p, i] && (!best || DI[p, i] < bd)) { best = i; bd = DI[p, i] }
      if (!best) break
      addedge(p, best, 1); IN[best] = 1; left--
    }
  }
  while (left > 0) {
    best = 0
    for (a = 1; a <= NP; a++) if (IN[a]) for (b = P + 1; b <= NP; b++) if (!IN[b]) {
      d = DI[a, b] * (PPORT[a] ? 1.15 : 1)
      if ((!best || d < bd) && !(abs(PY[a] - PY[b]) < 3 && d > 36) && !(abs(PX[a] - PX[b]) < 3 && d > 30) && !CR[a, b]) { best = b; ba = a; bd = d }
    }
    if (!best) {
      for (b = P + 1; b <= NP; b++) if (!IN[b] && (!best || abs(PC[b] - W / 2) < bd)) { best = b; bd = abs(PC[b] - W / 2) }
      PREL[best] = 1; ROOT[++nroot] = best; IN[best] = 1; left--; continue
    }
    addedge(ba, best, 1); IN[best] = 1; left--
  }
  for (a = P + 1; a <= NP; a++) {
    if (rnd() > 0.3) continue
    best = 0
    for (b = P + 1; b <= NP; b++) if (b != a && !HAS[a, b] && (!best || DI[a, b] < bd)) { best = b; bd = DI[a, b] }
    if (best && bd < 34 && !CR[a, best] && abs(PY[a] - PY[best]) >= 3 && abs(PX[a] - PX[best]) >= 3) addedge(a, best, 0)
  }

  # Messages: breadth-first from the roots; a link is drawn before a message crosses it.
  for (p = 1; p <= NP; p++) { PHIT[p] = INF; PDEP[p] = -1 }
  for (q = 1; q <= nroot; q++) { p = ROOT[q]; PHIT[p] = 1.1 + (PREL[p] ? 0.35 + rnd() * 0.2 : (q - 1) * 0.12); PDEP[p] = PREL[p] ? 2 : 0; QU[q] = p }
  qh = 1; qt = nroot; NPU = 0
  while (qh <= qt) {
    from = QU[qh++]
    for (e = 1; e <= NE; e++) {
      if (!ET[e]) continue
      to = EA[e] == from ? EB[e] : (EB[e] == from ? EA[e] : 0)
      if (!to || PPORT[to] || PHIT[to] != INF) continue
      ED[e] = from; EDEP[e] = PDEP[from] + 1; PDEP[to] = EDEP[e]
      EG[e] = 0.5 + (EDEP[e] - 1) * 0.11 + rnd() * 0.04; EGN[e] = EG[e] + EL[e] / 170
      st = max(PHIT[from] + 0.03 + rnd() * 0.05, EGN[e]); PHIT[to] = st + EL[e] / 150
      NPU++; PUE[NPU] = e; PUS[NPU] = st; PUT[NPU] = PHIT[to]; EPU[e] = 1; QU[++qt] = to
    }
  }
  for (e = 1; e <= NE; e++) {
    if (!ED[e]) ED[e] = dep(EA[e], 9) <= dep(EB[e], 9) ? EA[e] : EB[e]
    if (EG[e] < 0) { EDEP[e] = max(dep(EA[e], 3), dep(EB[e], 3)) + 1; EG[e] = 0.5 + (EDEP[e] - 1) * 0.11 + rnd() * 0.04; EGN[e] = EG[e] + EL[e] / 170 }
    # Braille cells in travel order: "lit" has every dot, "calm" every other one.
    s = ED[e]; o = s == EA[e] ? EB[e] : EA[e]; dx = PX[o] - PX[s]; dy = PY[o] - PY[s]
    n = max(abs(dx), abs(dy)); EN[e] = 0
    for (i = 0; i <= n; i++) {
      x = round(PX[s] + dx * i / n); y = round(PY[s] + dy * i / n); c = int(x / 2); r = int(y / 4)
      if ((c, r) in NODECELL) continue
      bit = BIT[y % 4, x % 2]
      j = EN[e]
      if (j && EC[e, j] == c && ER[e, j] == r) { ELIT[e, j] = bor(ELIT[e, j], bit); if (i % 2 == 0) ECALM[e, j] = bor(ECALM[e, j], bit) }
      else { j = ++EN[e]; EC[e, j] = c; ER[e, j] = r; ELIT[e, j] = bit; ECALM[e, j] = i % 2 ? 0 : bit; EP[e, j] = i / n }
      BUSY[c, r] = 1
    }
    for (j = 1; j <= EN[e]; j++) if (!ECALM[e, j]) ECALM[e, j] = ELIT[e, j]
  }

  # Background stars; near ones drift further as they settle.
  ND = 0
  for (k = 0; ND < free / 8 && k < free; k++) {
    c = int(rnd() * W); r = int(rnd() * H)
    if (blocked(c, r) || ((c, r) in NODECELL) || ((c, r) in BUSY)) continue
    BUSY[c, r] = 1; ND++; DC[ND] = c; DR[ND] = r; DN[ND] = rnd() < 0.3; DB[ND] = rnd() * 0.6; DP[ND] = rnd() * 6.28; DD[ND] = DN[ND] ? 7 : 3
  }

  # After the intro: each link that carried a message gets one every 5-11 s (out to the
  # lead, or on some links, every other time, a reply back), so ~1-3 run at once.
  for (e = 1; e <= NE; e++) if (EPU[e]) { PER[e] = 5 + rnd() * 6; PH[e] = rnd() * PER[e]; TRV[e] = EL[e] / 45; RPL[e] = rnd() < 0.3 }

  # XR_ART_AT: one frame at that moment, nothing else (scripts/awk-check.sh).
  if (AT != "") { frame(AT + 0); emit(1); printf "\n"; exit }
  # Play: a frame, a key check (any key skips to the end), a short sleep. With PID (the
  # install), three more rows under the sky: blank, the Node line, the progress line.
  KEYCMD = "dd bs=1 count=1 2>/dev/null </dev/tty"; DATECMD = "date +%s"
  EXTRA = PID != "" ? 3 : 0; STAT = 1; NOW = START; LPADS = ""; for (i = 0; i < LPAD; i++) LPADS = LPADS " "
  first = 1; stop = 0
  for (f = 0; f * DT <= TEND; f++) {
    if (EXTRA && f % 15 == 0) { DATECMD | getline NOW; close(DATECMD) }
    frame(f * DT); emit(first); first = 0; fflush()
    if (KEYS) { got = (KEYCMD | getline key); close(KEYCMD); if (got > 0) { stop = 1; break } }
    if (system("sleep " SLEEP)) { stop = 1; break } # Ctrl-C kills the sleep: stop at once (the shell trap exits)
  }
  # Then the sky keeps playing until the install is done (or a key, or Ctrl-C).
  if (EXTRA && !stop) {
    AMB = 1
    for (; ; f++) {
      if (system("kill -0 " PID " 2>/dev/null && sleep " SLEEP)) break
      if (f % 15 == 0) { DATECMD | getline NOW; close(DATECMD) }
      frame(f * DT); emit(0); fflush()
      if (KEYS) { got = (KEYCMD | getline key); close(KEYCMD); if (got > 0) break }
    }
  }
  # The still sky. While installing, the cursor stays on the emptied progress line for progress().
  AMB = 0; STAT = 0
  frame(99); emit(first); if (!EXTRA) printf "\n"; fflush()
}
'
}

# The sky plays when the terminal allows; else 1 (the caller prints the static mark and the
# Node line). It plays on while the install runs, with the Node line ($1) and the progress
# line under it, and ends with the cursor on the emptied progress line.
sky() {
  [ "$color" != none ] && [ "$narrow" = 0 ] && [ -z "${XREACHER_NO_ANIM:-}${XR_NO_ANIM:-}${CI:-}" ] || return 1
  [ "$cols" -ge 64 ] && [ "$rows" -ge 24 ] && [ "$tick" != 1 ] || return 1
  awk 'BEGIN { exit !(sqrt(4) == 2 && sin(0) == 0) }' </dev/null 2>/dev/null || return 1 # some busybox builds have no maths
  art
  fit
  H=11
  [ "$rows" -lt 30 ] && H=8 # short windows get the 8-row strip, so the finish still fits on screen
  printf '%s[?25l' "$ESC"
  i=0
  while [ "$i" -lt $((H + 3)) ]; do
    printf '\n'
    i=$((i + 1))
  done
  printf '%s[%sA' "$ESC" $((H + 3))
  LC_ALL=C awk -v W="$W" -v H="$H" -v PAD="$pad" -v MODE="$color" -v PAL="$pal" -v DT=0.0667 -v SLEEP=0.06 \
    -v KEYS="$keys" -v AT= -v BRL="$BRL" -v PID="$pid" -v START="$start" -v N="$n" -v LAB="$lab" -v LPAD="$left" \
    -v OKLINE="$1" "$SKY" </dev/null
  played=$?
  printf '%s[?25h' "$ESC"
  return "$played"
}

# XR_ART_AT=<t>: print the sky at t seconds and stop (no checks, no install). XR_ART_AMB=1:
# as it plays after the intro while an install is still running.
art_at() {
  art
  H=11
  [ "$rows" -lt 30 ] && H=8
  LC_ALL=C awk -v W="$W" -v H="$H" -v PAD="$pad" -v MODE="$color" -v PAL="$pal" -v KEYS=0 -v AT="$XR_ART_AT" \
    -v AMB="${XR_ART_AMB:-}" -v BRL="$BRL" "$SKY" </dev/null
}

# The static mark, for terminals that get no sky.
mark() {
  if [ "$tty" = 1 ] && [ "$narrow" = 0 ] && [ "$rows" -ge 24 ]; then
    printf '\n%s%s%s%s\n' "$L" "$W0" '██  ██ ██▀▀█▄ ██▀▀▀▀ ▄█▀▀█▄ ▄█▀▀▀▀ ██  ██ ██▀▀▀▀ ██▀▀█▄' "$RST"
    printf '%s%s%s%s\n' "$L" "$W1" ' ▀██▀  ██▄▄█▀ ██▄▄▄  ██▄▄██ ██     ██▄▄██ ██▄▄▄  ██▄▄█▀' "$RST"
    printf '%s%s%s%s\n' "$L" "$W2" ' ▄██▄  ██ ▀█▄ ██     ██  ██ ██     ██  ██ ██     ██ ▀█▄' "$RST"
    printf '%s%s%s%s\n' "$L" "$W3" '██  ██ ██  ██ ██▄▄▄▄ ██  ██ ▀█▄▄▄▄ ██  ██ ██▄▄▄▄ ██  ██' "$RST"
    printf '%s%sopen-source outbound agent%s                    %sP I L O T%s\n\n' "$L" "$MUTED" "$RST" "$ICEB" "$RST"
  elif [ "$color" != none ]; then
    printf '\n%s%s◆%s %sXREACHER%s %spilot%s\n\n' "$L" "$BLUE" "$RST" "$BLUEB" "$RST" "$ICEB" "$RST"
  else
    printf 'Xreacher Pilot installer\n\n'
  fi
}

# ok "text" ["aside"]: a done step on one line (the aside goes first, then the text is cut, if it won't fit).
ok() {
  t=$1 a=${2:-}
  [ "$tty" = 1 ] && [ $((left + 4 + ${#t} + ${#a})) -gt "$cols" ] && a=
  [ "$tty" = 1 ] && [ $((left + 2 + ${#t})) -gt "$cols" ] && t=$(printf "%.$((cols - left - 2))s" "$t")
  if [ "$color" = none ]; then printf '%s- %s%s\n' "$L" "$t" "${a:+ ($a)}"; else printf '\r%s%s✓%s %s%s%s  %s%s%s%s[K\n' "$L" "$MINT" "$RST" "$TEXT" "$t" "$RST" "$DIM" "$a" "$RST" "$ESC"; fi
}
note() {
  if [ "$color" = none ]; then printf '%s- %s\n' "$L" "$1"; else printf '%s%s○ %s%s\n' "$L" "$MUTED" "$1" "$RST"; fi
}

need_node() {
  cat >&2 <<MSG
$1 Xreacher Pilot needs Node 22.19 or newer. Install it one of these ways:

  macOS (Homebrew):  brew install node
  nvm:               curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash && . "\$HOME/.nvm/nvm.sh" && nvm install 24
  fnm:               curl -fsSL https://fnm.vercel.app/install | bash && fnm install 24

Then open a new terminal and run this again:
  curl -fsSL $INSTALL_URL | sh
MSG
  exit 1
}

# Node 22.19+, then npm, pnpm or bun. Sets pm, node_v, pm_v.
checks() {
  command -v node >/dev/null 2>&1 || need_node "Node.js is not installed."
  node_v=$(node -v 2>/dev/null </dev/null) || node_v=
  node_v=${node_v#v}
  major=${node_v%%.*}
  rest=${node_v#*.}
  minor=${rest%%.*}
  case $major in '' | *[!0-9]*) major=0 ;; esac
  case $minor in '' | *[!0-9]*) minor=0 ;; esac
  if [ "$major" -lt 22 ] || { [ "$major" -eq 22 ] && [ "$minor" -lt 19 ]; }; then
    need_node "You have Node ${node_v:-unknown}."
  fi
  for pm in npm pnpm bun ''; do
    [ -n "$pm" ] && command -v "$pm" >/dev/null 2>&1 && break
  done
  if [ -z "$pm" ]; then
    echo "No npm, pnpm or bun found. Install Node from nodejs.org (it includes npm), then run this again." >&2
    exit 1
  fi
  pm_v=$("$pm" -v 2>/dev/null </dev/null) || pm_v=
}

# True when the xr on the PATH is ours: it answers with a version (not another tool called xr). Sets ver.
ours() {
  ver=
  command -v xr >/dev/null 2>&1 || return 1
  ver=$(xr --version 2>/dev/null </dev/null) || ver=
  case $ver in [0-9]*.[0-9]*) return 0 ;; esac
  ver=
  return 1
}

# Where the package manager put xr and xreacher.
bin_dir() {
  if [ -n "$own_prefix" ]; then printf '%s\n' "$HOME/.local/bin"; return; fi
  case $pm in
    npm) p=$(npm prefix -g 2>/dev/null </dev/null) && [ -n "$p" ] && printf '%s\n' "${p%/}/bin" ;;
    pnpm) pnpm bin -g 2>/dev/null </dev/null ;;
    bun) bun pm bin -g 2>/dev/null </dev/null ;;
  esac
}

# put dir name: a link in dir to $bin/name. Another tool's file of that name stays; a link of
# ours from an earlier install (it leads to xreacher, or nowhere any more) is replaced.
put() {
  [ -e "$bin/$2" ] || return 1
  if [ -L "$1/$2" ] && { [ ! -e "$1/$2" ] || grep -qi xreacher "$1/$2" 2>/dev/null; }; then rm -f "$1/$2"; fi
  [ -e "$1/$2" ] || [ -L "$1/$2" ] && return 1
  ln -s "$bin/$2" "$1/$2" 2>/dev/null
}

# xr's folder is not on the PATH: links xr and xreacher into a folder that is, and that the
# user may write to. ~/.local/bin or ~/bin (made if missing), /usr/local/bin or Homebrew's,
# or the folder the package manager itself runs from (a version manager's shims). Sets linked.
link_bin() {
  [ -x "$bin/xr" ] || return 1
  self=$(command -v "$pm" 2>/dev/null) || self=
  for d in "$HOME/.local/bin" "$HOME/bin" /usr/local/bin /opt/homebrew/bin "${self%/*}"; do
    case $d in /*) ;; *) continue ;; esac
    case ":$PATH:" in *":$d:"*) ;; *) continue ;; esac
    [ "$d" = "$bin" ] && continue
    case $d in "$HOME"/*) mkdir -p "$d" 2>/dev/null ;; esac
    [ -d "$d" ] && [ -w "$d" ] || continue
    put "$d" xr || continue
    put "$d" xreacher
    linked=$d
    return 0
  done
  return 1
}

# The file a path leads to, through its links.
real() {
  f=$1
  while [ -L "$f" ]; do
    t=$(readlink "$f") || break
    case $t in /*) f=$t ;; *) f=${f%/*}/$t ;; esac
  done
  d=$(cd "${f%/*}" 2>/dev/null && pwd -P) || d=${f%/*}
  printf '%s/%s\n' "$d" "${f##*/}"
}

# ~ for the home folder, for messages.
tilde() { case $1 in "$HOME"/*) printf '~%s\n' "${1#"$HOME"}" ;; *) printf '%s\n' "$1" ;; esac; }

# No folder on the PATH to link into: sets line (puts xr's folder on the PATH) and now (the
# same plus xr, to paste into this terminal).
path_line() {
  case $bin in "$HOME"/*) d="\$HOME${bin#"$HOME"}" ;; *) d=$bin ;; esac
  case ${SHELL##*/} in
    fish) line="fish_add_path \"$d\"" now="$line; xr" ;;
    *) line="export PATH=\"$d:\$PATH\"" now="$line && xr" ;;
  esac
}

# Writes line into the rc file of the user's shell, for their next terminals.
# Prints the rc file's name; fails when it has nowhere to write the line.
add_path() {
  case ${SHELL##*/} in
    zsh) rc="$HOME/.zshrc" ;;
    fish) rc="${XDG_CONFIG_HOME:-$HOME/.config}/fish/config.fish" ;;
    bash) rc="$HOME/.bashrc" ;;
    *) rc="$HOME/.profile" ;;
  esac
  [ -d "$(dirname "$rc")" ] || return 1
  grep -qF "$line" "$rc" 2>/dev/null || { printf '\n# Xreacher Pilot\n%s\n' "$line" >>"$rc"; } 2>/dev/null || return 1
  printf '%s\n' "${rc#"$HOME"/}"
}

# An old `sudo npm` can leave files in npm's cache owned by root. npm then stops
# with EACCES/EEXIST before it installs anything ("File exists: .../_cacache/...").
# True when the cache holds an entry this user does not own, so we use one of our own.
cache_foreign() {
  cd=$(npm config get cache 2>/dev/null </dev/null) || cd=
  [ -n "$cd" ] && [ -d "$cd" ] || return 1
  [ -n "$(find "$cd" -maxdepth 5 ! -user "$(id -u)" -print 2>/dev/null | head -n 1)" ]
}

# npm: the release. dev: main from GitHub, before the release, when the registry can't be
# asked, or with XR_CHANNEL=dev. One try, stopped after 10 s (npm's own retries take over a
# minute, and a registry that never answers hangs it).
channel() {
  case ${XR_CHANNEL:-} in dev | npm) echo "$XR_CHANNEL"; return ;; esac
  if command -v npm >/dev/null 2>&1; then
    v=$(
      exec 2>/dev/null # no "Terminated" from the shell when the timer stops npm
      npm view "$PKG" version --fetch-retries=0 --fetch-timeout=8000 2>/dev/null </dev/null &
      p=$!
      (sleep 10 && kill "$p") >/dev/null 2>&1 &
      w=$!
      wait "$p"
      kill "$w" 2>/dev/null
    ) || v=
  else
    v=$(node -e 'fetch("https://registry.npmjs.org/xreacher/latest",{signal:AbortSignal.timeout(8000)}).then(r=>r.json()).then(j=>console.log(j.version||""),()=>{})' 2>/dev/null </dev/null) || v=
  fi
  v=$(printf '%s' "$v" | tr -d '"[:space:]') # json=true in .npmrc prints "0.1.0"
  case $v in '' | "$PLACEHOLDER") echo dev ;; *) echo npm ;; esac
}

# main from GitHub into $src, built and packed there (npm can't do it in one step: a global
# install of a git package skips the dev tools its build needs). Sets tgz, the package, and
# sha, main's commit, which GitHub writes into the archive's own header. The build is stamped
# with that commit and its date (dist/build.json; the files carry the commit's time).
# Each npm runs in the background, so a TERM reaches it: a background job's children ignore Ctrl-C.
build_main() {
  url="https://codeload.github.com/$REPO/tar.gz/main"
  if command -v curl >/dev/null 2>&1; then curl -fsSL "$url"; else wget -qO- "$url"; fi >"$src/main.tgz" || return 1
  sha=$(gzip -dc "$src/main.tgz" 2>/dev/null | dd bs=1024 count=1 2>/dev/null | tr -d '\000' | LC_ALL=C sed -n 's/.*comment=\([0-9a-f]\{40\}\).*/\1/p')
  tar -xzf "$src/main.tgz" -C "$src" && rm -f "$src/main.tgz" && cd "$src"/*/ &&
    { npm install --include=dev --no-audit --no-fund & kid=$!; wait "$kid"; } &&
    { [ -z "$sha" ] || node -e 'const fs=require("fs");fs.writeFileSync("dist/build.json",JSON.stringify({commit:process.argv[1],date:fs.statSync("package.json").mtime.toISOString()}))' "$sha" 2>/dev/null || :; } &&
    tgz=$(npm pack --ignore-scripts --silent)
}

# The preview: main from GitHub, installed from the packed result. Runs as the background job
# in $src (made by main, removed by cleanup).
preview() {
  kid=
  trap 'kill "$kid" 2>/dev/null; wait "$kid"; exit 143' TERM
  build_main && { npm install -g "./$tgz" & kid=$!; wait "$kid"; }
}

# main's commit now: one small answer from GitHub. Nothing when it can't be asked (offline,
# too many questions from this address): the archive's own header says it too.
latest() {
  api="https://api.github.com/repos/$REPO/commits/main"
  if command -v curl >/dev/null 2>&1; then s=$(curl -fsSL --max-time 20 -H 'Accept: application/vnd.github.sha' "$api" 2>/dev/null) || s=
  else s=$(wget -qO- --timeout=20 --header='Accept: application/vnd.github.sha' "$api" 2>/dev/null) || s=; fi
  case $s in *[!0-9a-f]*) s= ;; esac
  [ "${#s}" -eq 40 ] && printf '%s\n' "$s"
}

# The background update. xr starts it at most once a day (XR_SIDE=1, XR_HAVE=<the commit it
# was built from>). When main has moved past that, the new build goes next to the install, in
# ~/.xreacher/builds/<commit>, and xr runs it from its next start (src/cli/update.ts). The
# install on the PATH is not touched and nothing is printed: a failure changes nothing, and
# the next day tries again. The two newest builds stay, for a session still running the older.
# `xr update` runs the same thing in front and reads the result: 0 is up to date or updated.
# It follows main also once npm holds a release (the release is what a new install starts on).
side() {
  [ "$pm" = npm ] || return 1
  builds=${XREACHER_DIR:-$HOME/.xreacher}/builds
  want=$(latest) || want=
  [ -n "$want" ] && [ "$want" = "${XR_HAVE:-}" ] && return 0
  mkdir -p "$builds" 2>/dev/null || return 1
  prev=$(cat "$builds/current" 2>/dev/null) || prev=
  # Built already (by another terminal, or on a day the switch was cut short).
  if [ -n "$want" ] && [ -f "$builds/$want/node_modules/$PKG/dist/cli/run.js" ]; then printf '%s\n' "$want" >"$builds/current"; return 0; fi
  # One at a time; a mark left by a run that was killed goes after an hour.
  find "$builds/.busy" -maxdepth 0 -mmin +60 -exec rm -rf {} \; 2>/dev/null
  mkdir "$builds/.busy" 2>/dev/null || return 0
  src=$(mktemp -d 2>/dev/null) || { rmdir "$builds/.busy"; return 1; }
  trap 'cd /; rm -rf "$src" "$builds/.busy" "$builds/.new" ${cache_tmp:+"$cache_tmp"}' EXIT
  kid=
  build_main >/dev/null 2>&1 || return 1
  [ -n "$sha" ] || return 1
  [ "$sha" != "${XR_HAVE:-}" ] || return 0
  rm -rf "$builds/.new" "$builds/$sha"
  npm install --prefix "$builds/.new" --no-audit --no-fund "./$tgz" >/dev/null 2>&1 || return 1
  [ -f "$builds/.new/node_modules/$PKG/dist/cli/run.js" ] && [ -f "$builds/.new/node_modules/$PKG/dist/build.json" ] || return 1
  : >"$builds/.new/new"
  mv "$builds/.new" "$builds/$sha" && printf '%s\n' "$sha" >"$builds/current" || return 1
  for d in "$builds"/*/; do
    d=${d%/}
    case ${d##*/} in "$sha" | "$prev") ;; *) rm -rf "$d" ;; esac
  done
  return 0
}

# One link with a message on it: start node, n dots, end node (flares when it lands).
bar() {
  pos=$(($1 % (n + 4))) BAR="$BLUE•" j=0
  while [ "$j" -lt "$n" ]; do
    case $((pos - j)) in 0) BAR="$BAR$WHITE●" ;; 1) BAR="$BAR$ICE•" ;; 2) BAR="$BAR$EDGEHI∙" ;; *) BAR="$BAR$DEEP·" ;; esac
    j=$((j + 1))
  done
  if [ "$pos" -eq "$n" ]; then BAR="$BAR$WHITE✦$RST"; elif [ "$pos" -eq $((n + 1)) ]; then BAR="$BAR$ICE✦$RST"; else BAR="$BAR$NODE•$RST"; fi
}

# The progress line's link (n dots) and label, cut so the line always fits on one line.
fit() {
  n=12
  [ "$cols" -lt 50 ] && n=6
  budget=$((cols - left - n - 3 - 8))
  lab=$label
  if [ "$budget" -lt 4 ]; then lab=; elif [ "${#lab}" -gt "$budget" ]; then lab="$(printf "%.$((budget - 1))s" "$lab")…"; fi
}

# Waits for the install started in main, with a progress line (if the sky didn't wait it out).
progress() {
  if [ "$color" != none ] && kill -0 "$pid" 2>/dev/null; then
    fit
    printf '%s[?25l' "$ESC"
    i=0
    while kill -0 "$pid" 2>/dev/null; do
      bar "$i"
      printf '\r%s%s %s%s%s  %s%ss%s%s[K' "$L" "$BAR" "$TEXT" "$lab" "$RST" "$DIM" "$(($(date +%s) - start))" "$RST" "$ESC"
      i=$((i + 1))
      sleep "$tick"
    done
    printf '\r%s[K%s[?25h' "$ESC" "$ESC"
  elif [ "$color" = none ]; then
    printf '%s- %s ...\n' "$L" "$label"
  fi
  wait "$pid"
  rc=$?
  pid=
  took=$(($(date +%s) - start))
}

# run_line end: "Run [ xr ] in the folder ...", the command on a pill; end is printf's line end.
run_line() {
  if [ "$color" != none ]; then
    printf '%s  %s%s%s' "$L" "$MUTED" "$run_l" "$RST"
    [ -n "$cmd" ] && printf '  %s %s %s' "$PILL" "$cmd" "$RST"
    [ -n "$run_r" ] && printf '  %s%s%s' "$MUTED" "$run_r" "$RST"
  else
    printf '%s  %s' "$L" "$run_l"
    [ -n "$cmd" ] && printf ': %s' "$cmd"
    [ -n "$run_r" ] && printf '   %s' "$run_r"
  fi
  printf "$1"
}

# A message runs along the rule and lights the last star, then what to run.
finish() {
  if [ "$narrow" = 1 ]; then w=30; else w=53; fi
  [ "$w" -gt $((cols - left - 3)) ] && w=$((cols - left - 3))
  line= j=0
  while [ "$j" -lt "$w" ]; do line="$line─" j=$((j + 1)); done
  printf '\n'
  if [ "$color" != none ]; then
    printf '%s[?25l' "$ESC"
    f=0
    while [ "$f" -le $((w / 4 + 2)) ] && [ "$tick" != 1 ]; do
      head=$((f * 4)) j=0 run=
      while [ "$j" -lt "$w" ]; do
        d=$((head - j))
        if [ "$d" -lt 0 ]; then run="$run "
        elif [ "$d" -lt 2 ]; then run="$run$WHITE─"
        elif [ "$d" -lt 6 ]; then run="$run$ICE─"
        elif [ "$d" -lt 12 ]; then run="$run$BLUE─"
        else run="$run$EDGE─"; fi
        j=$((j + 1))
      done
      if [ "$head" -ge "$w" ]; then end="$WHITE✦"; else end="$DEEP·"; fi
      printf '\r%s%s◆%s%s%s' "$L" "$BLUE" "$run" "$end" "$RST"
      f=$((f + 1))
      sleep 0.012
    done
    printf '\r%s%s◆%s%s%s✦%s%s[?25h\n' "$L" "$BLUE" "$EDGE" "$line" "$ICE" "$RST" "$ESC"
  elif [ "$tty" = 1 ]; then
    printf '%s◆%s✦\n' "$L" "$line"
  fi
  name="Xreacher Pilot${ver:+ $ver}"
  # What to run: xr, or the line that also puts it on this terminal's PATH. Pilot starting by
  # itself: only how to come back.
  run_l="Run" cmd=xr run_r="in the folder Pilot should work in."
  [ "$narrow" = 1 ] && run_r="in your project folder."
  [ "$go" = 1 ] && run_l="Starting Pilot. Next time, run" run_r=
  if [ "$on_path" != 1 ]; then
    cmd=$now run_r=
    [ "$go" = 1 ] && run_l="Starting Pilot." cmd=
    [ -z "$now" ] && run_l="Open a new terminal, then run" cmd=xr
  fi
  if [ "$narrow" = 1 ]; then
    printf '%s  %sXreacher Pilot is installed.%s\n' "$L" "$TEXTB" "$RST"
    run_line '\n'
    printf '%s  %sSign in free, or use your own key.%s\n\n' "$L" "$MUTED" "$RST"
    return
  fi
  gap='\n'
  [ "$tty" = 1 ] && [ "$rows" -lt 26 ] && gap= # short windows: no blank lines, so the wordmark stays on screen
  printf "%s  %s%s is installed.%s\n$gap" "$L" "$TEXTB" "$name" "$RST"
  run_line "\n$gap"
  printf '%s  %sSign in free: %s1.9B+ leads%s%s, enrichment and sending.%s\n' "$L" "$MUTED" "$TEXT" "$RST" "$MUTED" "$RST"
  printf '%s  %sOr use your own model key, no account needed.%s\n' "$L" "$MUTED" "$RST"
  printf '%s  %sxr help%s%s  ·  %sgithub.com/%s%s\n\n' "$L" "$BLUE" "$RST" "$DIM" "$BLUE" "$REPO" "$RST"
}

main() {
  setup
  if [ -n "${XR_ART_AT:-}" ]; then art_at; return; fi
  checks
  # npm's global folder must be writable (system Node on macOS/Linux often isn't, when Node
  # came from the official package or the distro). Rather than stop and ask for sudo, use a
  # folder of the user's own: set it in npm's config, so later `npm i -g` works too, and add
  # it to their PATH at the end.
  if [ "$pm" = npm ] && [ -z "${XR_SIDE:-}" ]; then
    gp=$(npm prefix -g 2>/dev/null </dev/null) || gp=
    if [ -d "$gp" ] && ! { [ -w "$gp/lib/node_modules" ] || { [ ! -e "$gp/lib/node_modules" ] && [ -w "$gp" ]; }; }; then
      # Install into a folder of the user's own instead of asking for sudo. Saved in npm's
      # config so later `npm i -g` works too; the PATH line goes in at the end.
      npm config set prefix "$HOME/.local" >/dev/null 2>&1 </dev/null || prefix_note=1
      own_prefix=1
      npm_config_prefix="$HOME/.local"
      export npm_config_prefix
    fi
  fi
  preview=0
  # A cache left by an old `sudo npm` makes npm stop before it installs (EACCES/EEXIST):
  # give this run a cache of its own instead, without asking for sudo.
  if [ "$pm" = npm ] && cache_foreign; then
    cache_tmp=$(mktemp -d 2>/dev/null) || cache_tmp="${TMPDIR:-/tmp}/xreacher-npm-cache.$$"
    npm_config_cache="$cache_tmp"
    export npm_config_cache
  fi
  if [ -n "${XR_SIDE:-}" ]; then side; exit $?; fi
  [ "$(channel)" = dev ] && preview=1
  if [ "$preview" = 1 ]; then
    if [ "$pm" != npm ]; then
      echo "The preview build installs with npm, which comes with Node. Install Node from nodejs.org, then run this again." >&2
      exit 1
    fi
    label="Installing xreacher from GitHub with npm"
    set -- preview
  else
    label="Installing xreacher with $pm"
    # Never the placeholder, whatever the registry said.
    case $pm in npm) set -- npm install -g "$PKG@>$PLACEHOLDER" ;; *) set -- "$pm" add -g "$PKG@>$PLACEHOLDER" ;; esac
  fi

  trap cleanup EXIT
  trap 'cleanup; printf "\n"; exit 130' INT
  trap 'cleanup; exit 143' TERM
  trap 'cleanup; exit 129' HUP
  # The install runs while the sky plays (output to a log, shown only on failure).
  log=$(mktemp 2>/dev/null) || log="${TMPDIR:-/tmp}/xreacher-install.$$"
  if [ "$preview" = 1 ]; then src=$(mktemp -d 2>/dev/null) || { src="${TMPDIR:-/tmp}/xreacher-preview.$$" && mkdir -p "$src"; } || exit 1; fi
  start=$(date +%s)
  "$@" >"$log" 2>&1 </dev/null &
  pid=$!

  # Keys skip the sky and don't echo over the progress line (any key; Ctrl-C still stops).
  keys=0
  if [ "$color" != none ] && tty_saved=$( { stty -g </dev/tty; } 2>/dev/null) && stty -icanon -echo min 0 time 0 2>/dev/null </dev/tty; then keys=1; else tty_saved=; fi
  if [ "$keys" = 1 ] && light_bg; then pal="$PAL_DARK $PAL_LIGHT" && tones; fi
  found="Node $node_v and $pm${pm_v:+ $pm_v}"
  sky "$(ok "$found" found)" || { mark; ok "$found" found; }
  progress
  [ "$keys" = 1 ] && drain
  if [ -n "$tty_saved" ]; then stty "$tty_saved" 2>/dev/null </dev/tty; tty_saved=; fi
  if [ "$rc" -ne 0 ]; then
    if [ "$color" = none ]; then printf '%s- %s failed\n\n' "$L" "$label"; else printf '\r%s%s✗%s %s%s failed%s%s[K\n\n' "$L" "$RED" "$RST" "$TEXT" "$label" "$RST" "$ESC"; fi
    tail -n 15 "$log" | sed "s/^/$L  /" >&2
    if grep -q NO_GLOBAL_BIN_DIR "$log"; then
      printf '\npnpm has no global folder yet: run pnpm setup, open a new terminal, then run this again.\n' >&2
    elif grep -q "EACCES\|EEXIST" "$log"; then
      printf '\nA permissions error. If npm could not write its cache, fix that folder and run this again:\n  sudo chown -R "$(id -u):$(id -g)" "$(npm config get cache)"\nOtherwise use Node from nvm, fnm or brew, or give npm a folder of your own:\n  npm config set prefix ~/.local\n' >&2
    fi
    exit 1
  fi
  rm -f "$log"
  log=
  # A piped installer can't change the PATH of the terminal that ran it: when xr's folder is
  # not on it, link xr and xreacher into a folder that is.
  bin=$(bin_dir) || bin=
  on_path=0
  if ours; then
    on_path=1
    # The xr in front may be an older install (a global npm one from before, in another
    # folder): then that file is made to run this install, or the last screen names it.
    front=$(command -v xr)
    if [ -x "$bin/xr" ] && [ "$(real "$front")" != "$(real "$bin/xr")" ]; then
      if [ -L "$front" ] && [ -w "${front%/*}" ] && rm -f "$front" && ln -s "$bin/xr" "$front"; then
        relinked=$front
        if [ -L "${front%/*}/xreacher" ] && [ -e "$bin/xreacher" ]; then rm -f "${front%/*}/xreacher" && ln -s "$bin/xreacher" "${front%/*}/xreacher"; fi
        ours || on_path=0
      else on_path=0 older=$front; fi
    fi
  elif [ -n "$bin" ] && link_bin && ours; then on_path=1; fi
  [ "$on_path" = 1 ] || { [ -x "$bin/xr" ] && ver=$("$bin/xr" --version 2>/dev/null </dev/null); } || ver=
  ok "Installed xreacher${ver:+ $ver}" "${took}s"
  [ -n "$cache_tmp" ] && note "npm's cache has files owned by root: this install used a temporary cache"
  [ -n "$prefix_note" ] && note "npm could not save the new folder; set it yourself: npm config set prefix ~/.local"
  both="xr and xreacher are"
  command -v xreacher >/dev/null 2>&1 || both="xr is"
  if [ "$on_path" = 1 ]; then
    ok "$both on your PATH" "${linked:+linked in $(tilde "$linked")}"
    [ -n "$relinked" ] && note "An older xr was first on your PATH: $(tilde "$relinked") runs this install now"
  else
    if [ -n "$older" ]; then note "An older xr comes first on your PATH: $older"
    elif command -v xr >/dev/null 2>&1; then note "Another xr comes first on your PATH: $(command -v xr)"; fi
    if [ -x "$bin/xr" ]; then
      path_line
      if f=$(add_path); then ok "$(tilde "$bin") is on your PATH for new terminals ($f)"; else note "Add this line to your shell profile:  $line"; fi
    else note "Open a new terminal so xr is on your PATH"; fi
  fi
  # In a real terminal Pilot starts right here. The script's own stdin is the pipe from curl,
  # so Pilot reads the terminal itself.
  go=0 app=xr
  [ "$on_path" = 1 ] || app="$bin/xr"
  if [ "$tty" = 1 ] && [ -z "${CI:-}" ] && [ -z "${XR_NO_START:-}" ] && { [ "$on_path" = 1 ] || [ -x "$app" ]; } && (exec </dev/tty) 2>/dev/null; then go=1; fi
  finish
  [ "$go" = 1 ] || return 0
  # A second line pasted with the command (the `xr` of older instructions) is not typed into Pilot.
  if tty_saved=$( { stty -g </dev/tty; } 2>/dev/null) && stty -icanon -echo min 0 time 0 2>/dev/null </dev/tty; then drain; fi
  cleanup    # the terminal as it was, and no temp files left while Pilot runs
  trap : INT # Ctrl-C is Pilot's while it runs
  "$app" </dev/tty
  [ "$on_path" = 1 ] || printf '\n%s  %sTo start Pilot again in this terminal:%s  %s %s %s\n\n' "$L" "$MUTED" "$RST" "$PILL" "$now" "$RST"
}

main "$@"
