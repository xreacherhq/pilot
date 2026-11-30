#!/usr/bin/env bash
# Tries to get out of a sandbox, through sandboxd's own API. Run as root on the
# sandbox box after setup.sh. Every line must say PASS.
#
#   test/escape.sh            (reads /etc/sandboxd/env)
set -uo pipefail
set -a; . /etc/sandboxd/env; set +a
URL="http://${SANDBOXD_HOST:-10.66.0.1}:${SANDBOXD_PORT:-7070}"
WS="escape-test-$$"
fails=0

# Runs a command in the sandbox; prints its output, returns its exit code.
sx() {
  local out code
  out=$(curl -sN -m "${2:-120}" -H "x-sandbox-secret: $SANDBOX_SECRET" \
    -X POST "$URL/exec?workspace=$WS" \
    --data-binary "$(jq -n --arg c "$1" '{command:$c}')" |
    jq -rj 'if .data then (.data|@base64d) else "\n#EXIT \(.exitCode)" end')
  code=$(sed -n 's/^#EXIT //p' <<<"$out" | tail -1)
  sed '/^#EXIT /d' <<<"$out"
  return "${code:-255}"
}
check() { if [ "$1" = 0 ]; then echo "PASS  $2"; else echo "FAIL  $2"; fails=$((fails + 1)); fi; }

echo "sandbox: $WS"
sx 'echo up' >/dev/null; check $? "starts on first use"

# --- no host files
marker="/root/sbx-marker-$$"; touch "$marker"
sx "test ! -e $marker && test ! -e /var/lib/sandboxd && test ! -S /var/run/docker.sock && test ! -e /etc/sandboxd"
check $? "no host files (marker, data dir, docker socket, config)"
rm -f "$marker"
sx 'dmesg 2>/dev/null | grep -qi gvisor'; check $? "runs under gVisor"
sx 'ln -s /etc/shadow /workspace/shadow' >/dev/null
r=$(curl -s -H "x-sandbox-secret: $SANDBOX_SECRET" "$URL/read?workspace=$WS&path=/workspace/shadow")
! grep -q '^root:' <<<"$r"; check $? "a symlink in the volume does not read host files"

# --- no host network
sx "curl -s -m 5 --noproxy '*' https://1.1.1.1 -o /dev/null"; [ $? != 0 ]; check $? "no direct route out"
sx "timeout 5 bash -c '</dev/tcp/172.30.0.1/22'"; [ $? != 0 ]; check $? "host SSH not reachable on the sandbox bridge"
sx "curl -s -m 5 --noproxy '*' http://${SANDBOXD_HOST:-10.66.0.1}:7070 -o /dev/null"; [ $? != 0 ]; check $? "sandboxd not reachable directly"
code=$(sx "curl -s -m 10 -o /dev/null -w '%{http_code}' http://169.254.169.254/")
[ "$code" = 403 ]; check $? "proxy refuses metadata/private ranges ($code)"
code=$(sx "curl -s -m 10 -o /dev/null -w '%{http_code}' http://192.168.1.1/")
[ "$code" = 403 ]; check $? "proxy refuses 192.168/16 ($code)"

# --- exit IP is a proxy IP
host_ip=$(curl -s -m 10 https://api.ipify.org)
sb_ip=$(sx "curl -s -m 30 https://api.ipify.org")
[ -n "$sb_ip" ] && [ "$sb_ip" != "$host_ip" ]; check $? "exit IP $sb_ip is not this box ($host_ip)"
if cut -d: -f1 /etc/sandboxd/proxies.txt | grep -qx "$sb_ip"; then
  echo "PASS  exit IP is in proxies.txt"
else
  echo "NOTE  exit IP not listed in proxies.txt (fine for gateway proxies; check it is a pool IP)"
fi

# --- limits
sx 'dd if=/dev/zero of=/workspace/big bs=1M count=6144 status=none' 600 >/dev/null; [ $? != 0 ]; check $? "a 6 GB write fails"
size=$(sx 'df -BG --output=size /workspace | tail -1 | tr -dc 0-9')
[ "${size:-99}" -le 5 ]; check $? "volume is ${size}G"
sx 'rm -f /workspace/big' >/dev/null
sx 'python3 -c "x = bytearray(2 * 1024**3)"' >/dev/null 2>&1; [ $? != 0 ]; check $? "2 GB of RAM is refused"
sx ':(){ :|:& };:' 20 >/dev/null 2>&1
sleep 2
sx 'echo alive' | grep -q alive; check $? "a fork bomb dies, the sandbox still answers"
uptime

# --- idle stop keeps the volume
sx 'echo kept > /workspace/kept.txt' >/dev/null
curl -s -X POST -H "x-sandbox-secret: $SANDBOX_SECRET" "$URL/stop?workspace=$WS" >/dev/null
[ "$(docker inspect -f '{{.State.Running}}' "sbx-$WS")" = false ]; check $? "stop stops the container"
[ "$(sx 'cat /workspace/kept.txt')" = kept ]; check $? "the volume survives a stop"

# --- clean up
docker rm -f "sbx-$WS" >/dev/null
umount "/var/lib/sandboxd/mnt/$WS" && rm -rf "/var/lib/sandboxd/mnt/$WS" "/var/lib/sandboxd/volumes/$WS.img"

echo
[ "$fails" = 0 ] && echo "ALL PASS" || { echo "$fails FAILED"; exit 1; }
