#!/usr/bin/env bash
# Sets up a fresh Ubuntu 24.04 box as the sandbox server. Run as root, from
# this folder. Safe to run again.
#
#   CLOUD_WG_PUBKEY=<the cloud server's WireGuard public key> ./setup.sh
#
# Before it: put the proxy pool in /etc/sandboxd/proxies.txt, one
# host:port:user:pass per line (kept off the repo).
set -euo pipefail
cd "$(dirname "$0")"

: "${CLOUD_WG_PUBKEY:?set CLOUD_WG_PUBKEY (WireGuard public key of the cloud server)}"
WG_ADDR=10.66.0.1      # this box on the tunnel; sandboxd listens here only
WG_PEER=10.66.0.2      # the cloud server on the tunnel
WG_PORT=51820
SUBNET=172.30.0.0/24   # sbx-net; the egress proxy sits at .2
EGRESS_IP=172.30.0.2

[ -s /etc/sandboxd/proxies.txt ] || { echo "missing /etc/sandboxd/proxies.txt"; exit 1; }

echo "== packages"
apt-get update
apt-get install -y ca-certificates curl gnupg jq ufw wireguard-tools docker.io e2fsprogs

echo "== gVisor"
if ! command -v runsc >/dev/null; then
  curl -fsSL https://gvisor.dev/archive.key | gpg --dearmor -o /usr/share/keyrings/gvisor-archive-keyring.gpg
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/gvisor-archive-keyring.gpg] https://storage.googleapis.com/gvisor/releases release main" \
    > /etc/apt/sources.list.d/gvisor.list
  apt-get update && apt-get install -y runsc
fi
runsc install
systemctl restart docker

echo "== Node 24"
if ! node -v 2>/dev/null | grep -q '^v2[4-9]'; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi

echo "== WireGuard"
mkdir -p /etc/wireguard && chmod 700 /etc/wireguard
[ -f /etc/wireguard/wg0.key ] || (umask 077 && wg genkey > /etc/wireguard/wg0.key)
cat > /etc/wireguard/wg0.conf <<EOF
[Interface]
Address = ${WG_ADDR}/24
ListenPort = ${WG_PORT}
PostUp = wg set %i private-key /etc/wireguard/wg0.key

[Peer]
PublicKey = ${CLOUD_WG_PUBKEY}
AllowedIPs = ${WG_PEER}/32
EOF
chmod 600 /etc/wireguard/wg0.conf
systemctl enable --now wg-quick@wg0
systemctl restart wg-quick@wg0

echo "== sandbox image and network"
mkdir -p /opt/sandboxd /var/lib/sandboxd
cp server.ts package.json /opt/sandboxd/
docker build -t xreacher-sandbox:latest .
docker network inspect sbx-net >/dev/null 2>&1 ||
  docker network create --internal --subnet "$SUBNET" \
    -o com.docker.network.bridge.name=sbx0 sbx-net

echo "== egress proxy"
peers=$(awk -F: 'NF>=4 && $1 !~ /^#/ {
  printf "cache_peer %s parent %s 0 no-query no-digest round-robin login=%s:%s name=p%d\n", $1, $2, $3, $4, NR }' \
  /etc/sandboxd/proxies.txt)
(umask 077 && PEERS="$peers" awk '{ if ($0 == "@PEERS@") print ENVIRON["PEERS"]; else print }' \
  egress/squid.conf.template > /etc/sandboxd/squid.conf)
chmod 644 /etc/sandboxd/squid.conf   # read by squid inside its container
docker rm -f sbx-egress >/dev/null 2>&1 || true
docker run -d --name sbx-egress --restart=always \
  --network sbx-net --ip "$EGRESS_IP" \
  -v /etc/sandboxd/squid.conf:/etc/squid/squid.conf:ro \
  ubuntu/squid:latest
docker network connect bridge sbx-egress

echo "== sandboxd"
if [ ! -f /etc/sandboxd/env ]; then
  (umask 077 && printf 'SANDBOX_SECRET=%s\nSANDBOXD_HOST=%s\n' "$(openssl rand -hex 32)" "$WG_ADDR" > /etc/sandboxd/env)
fi
cp sandboxd.service /etc/systemd/system/sandboxd.service
systemctl daemon-reload
systemctl enable --now sandboxd
systemctl restart sandboxd

echo "== firewall (ufw)"
ufw default deny incoming
ufw default allow outgoing
# Sandboxes reach nothing on the host itself (Docker's --internal only blocks
# forwarding); this must come before the allows.
ufw deny in on sbx0
ufw allow OpenSSH
ufw allow "${WG_PORT}/udp"
ufw allow in on wg0 to "$WG_ADDR" port 7070 proto tcp
ufw --force enable

echo
echo "Done. This box's WireGuard public key (for the cloud side's [Peer]):"
wg pubkey < /etc/wireguard/wg0.key
echo "The shared secret is in /etc/sandboxd/env (SANDBOX_SECRET). Copy it to the"
echo "cloud worker's env as SANDBOX_SECRET, with SANDBOX_URL=http://${WG_ADDR}:7070."
echo "Then run: test/escape.sh"
