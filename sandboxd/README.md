# sandboxd

A small HTTP server that gives every workspace its own Linux computer: one
Docker container per workspace under gVisor (`runsc`), with a 5 GB volume at
`/workspace`. Pilot's `bash`, `read`, `write` and `edit` tools run there.

- 1 CPU, 1 GB RAM (no swap), 256 processes, read-only root, `/tmp` 256 MB.
- A 5 GB ext4 loop file per workspace, mounted at `/workspace`. It is kept when
  the container stops.
- No network. The container sits on an internal Docker network (`sbx-net`)
  whose only other member is the egress proxy (squid). The proxy refuses
  private and special ranges and sends everything else through our proxy
  pool, never from the box's own IP.
- Starts on first use, stops after 15 idle minutes.
- Files are read and written from inside the container, never through the
  host path, so a symlink in the volume can't reach host files.

## API

Reached over WireGuard only (`10.66.0.1:7070`). Every request carries the
shared secret in `x-sandbox-secret`. Every route takes `?workspace=<id>`
(`[A-Za-z0-9_-]{1,64}`); file routes also take `&path=<absolute path>`.

| Route | Body | Answer |
| --- | --- | --- |
| `POST /exec` | `{"command": "...", "cwd": "/workspace"}` | NDJSON: `{"data":"<base64>"}` frames (stdout and stderr), then `{"exitCode":n}` |
| `GET /read` | | the file's bytes, or 404 `{error}` |
| `PUT /write` | the file's bytes | `{ok:true}`; parent folders are made |
| `GET /list` | | `{entries:[{name,type,size,mtime}]}` |
| `POST /stop` | | `{ok:true}`; the volume stays |

Closing an `/exec` request kills the command and everything it started in the
container. If even that can't run (a fork bomb used all the processes), the
container is killed; the next call starts it again.

## Set up a box

On a fresh Ubuntu 24.04 server, as root:

```sh
mkdir -p /etc/sandboxd
# The proxy pool, one host:port:user:pass per line (kept off the repo):
nano /etc/sandboxd/proxies.txt
CLOUD_WG_PUBKEY=<WireGuard public key of the cloud server> ./setup.sh
test/escape.sh
```

`setup.sh` installs Docker, gVisor, WireGuard and Node 24, builds the image
(`Dockerfile`), makes `sbx-net` and the egress proxy
(`egress/squid.conf.template`), writes `/etc/sandboxd/env` with a new secret,
installs `sandboxd.service` and turns on ufw (SSH, WireGuard, and port 7070 on
`wg0` only; nothing on the host is reachable from the sandbox bridge `sbx0`). It prints this box's WireGuard public key for the cloud side.

On the cloud side, set `SANDBOX_URL=http://10.66.0.1:7070` and
`SANDBOX_SECRET` (from `/etc/sandboxd/env`) for the Pilot worker. Without
both, Pilot has no sandbox tools.

## Config

`/etc/sandboxd/env`: `SANDBOX_SECRET` (required), `SANDBOXD_HOST`
(10.66.0.1), `SANDBOXD_PORT` (7070), `SANDBOXD_DATA` (/var/lib/sandboxd),
`SANDBOXD_IMAGE` (xreacher-sandbox:latest), `SANDBOXD_NETWORK` (sbx-net),
`SANDBOXD_PROXY` (http://172.30.0.2:3128).

## Tests

- `npm test` (Node 24): request handling and the Docker commands, with a fake
  `docker`.
- `test/escape.sh` on the box: no host files, gVisor, no direct route out,
  host and private ranges refused, exit IP is a proxy IP, a 6 GB write fails,
  2 GB of RAM is refused, a fork bomb dies, the volume survives a stop.

## Troubleshooting

- `journalctl -u sandboxd -f`: the server's log. `docker ps --filter label=sandboxd=1`: running sandboxes.
- Start fails with `runsc`: run `runsc install && systemctl restart docker`.
- Start fails with `volume:`: the loop mount. Check `df /var/lib/sandboxd` and `losetup -a`.
- No web access from a sandbox: `docker logs sbx-egress` (403 = private range
  refused; 503 = the proxy pool refused or is down; check
  `/etc/sandboxd/proxies.txt` and re-run `setup.sh`).
- The cloud can't reach sandboxd: `wg show` (a recent handshake?) and `ufw status`.
- A stuck sandbox: `POST /stop`, or `docker rm -f sbx-<workspace>`. The volume
  in `/var/lib/sandboxd/volumes` stays.
