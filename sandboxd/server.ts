/**
 * sandboxd: one gVisor container per workspace, driven over HTTP.
 *
 * Reached only over WireGuard, with a shared secret in `x-sandbox-secret`.
 * Every route takes `?workspace=<id>`; file routes also take `&path=/abs/path`.
 *
 *   POST /exec   body {command, cwd?}  -> NDJSON: {"data":"<base64>"}... then {"exitCode":n}
 *   GET  /read                         -> the file's bytes (404 + {error} when unreadable)
 *   PUT  /write  body = the file       -> {ok:true} (parent folders are made)
 *   GET  /list                         -> {entries:[{name,type,size,mtime}]}
 *   POST /stop                         -> {ok:true} (the volume stays)
 *
 * A container starts on first use and stops after 15 idle minutes. Files are
 * read and written from inside the container, never through the host path,
 * so a symlink in the volume can't reach host files.
 *
 * Runs on Node 24 as plain TypeScript (type stripping): `node server.ts`.
 */
import { spawn as nodeSpawn, type ChildProcess } from "node:child_process";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { fileURLToPath } from "node:url";

export const LIMITS = {
  cpus: "1",
  memory: "1g",
  pids: 256,
  disk: "5G",
  idleMs: 15 * 60_000,
};

export type Config = {
  secret: string;
  host: string;
  port: number;
  /** Loop files in `volumes/`, their mounts in `mnt/`. */
  dataDir: string;
  image: string;
  /** The internal Docker network: its only way out is the egress proxy. */
  network: string;
  /** The egress proxy, as the sandbox sees it. */
  proxy: string;
};

export function configFromEnv(env: NodeJS.ProcessEnv): Config {
  if (!env.SANDBOX_SECRET) throw new Error("SANDBOX_SECRET is not set");
  return {
    secret: env.SANDBOX_SECRET,
    host: env.SANDBOXD_HOST || "10.66.0.1",
    port: Number(env.SANDBOXD_PORT || 7070),
    dataDir: env.SANDBOXD_DATA || "/var/lib/sandboxd",
    image: env.SANDBOXD_IMAGE || "xreacher-sandbox:latest",
    network: env.SANDBOXD_NETWORK || "sbx-net",
    proxy: env.SANDBOXD_PROXY || "http://172.30.0.2:3128",
  };
}

export type Spawn = (cmd: string, args: string[]) => ChildProcess;

export const validWorkspace = (ws: unknown): ws is string =>
  typeof ws === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(ws);
const validPath = (p: unknown): p is string =>
  typeof p === "string" && p.startsWith("/") && !p.includes("\0");

export const containerName = (ws: string) => `sbx-${ws}`;

/** Makes (once) and mounts the workspace's 5 GB ext4 loop file. Idempotent. */
const VOLUME_SCRIPT = `set -e
img="$1"; mnt="$2"
mkdir -p "$(dirname "$img")" "$mnt"
if [ ! -f "$img" ]; then
  truncate -s ${LIMITS.disk} "$img.new"
  mkfs.ext4 -q -F -m 0 "$img.new"
  mv "$img.new" "$img"
fi
mountpoint -q "$mnt" || mount -o loop,nosuid,nodev "$img" "$mnt"
chown 1000:1000 "$mnt"`;

export function volumeCommand(ws: string, cfg: Config): [string, string[]] {
  return [
    "sh",
    [
      "-c",
      VOLUME_SCRIPT,
      "sh",
      `${cfg.dataDir}/volumes/${ws}.img`,
      `${cfg.dataDir}/mnt/${ws}`,
    ],
  ];
}

export function runArgs(ws: string, cfg: Config): string[] {
  const env = (k: string, v: string) => ["-e", `${k}=${v}`];
  return [
    "run",
    "-d",
    "--name",
    containerName(ws),
    "--label",
    "sandboxd=1",
    "--runtime=runsc",
    "--init",
    `--cpus=${LIMITS.cpus}`,
    `--memory=${LIMITS.memory}`,
    `--memory-swap=${LIMITS.memory}`,
    `--pids-limit=${LIMITS.pids}`,
    "--network",
    cfg.network,
    // Names resolve at the proxy; the sandbox gets no DNS of its own.
    "--dns",
    "127.0.0.1",
    "--read-only",
    "--tmpfs",
    "/tmp:rw,nosuid,size=256m",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--user",
    "1000:1000",
    "-v",
    `${cfg.dataDir}/mnt/${ws}:/workspace`,
    "-w",
    "/workspace",
    ...env("HOME", "/workspace"),
    ...["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"].flatMap((k) =>
      env(k, cfg.proxy)
    ),
    ...env("NO_PROXY", "localhost,127.0.0.1"),
    cfg.image,
    "sleep",
    "infinity",
  ];
}

/** Runs the command under a bash whose pid is kept, so an abort can kill the whole tree. */
export function execArgs(ws: string, id: string, command: string, cwd: string) {
  return [
    "exec",
    "-w",
    cwd,
    containerName(ws),
    "bash",
    "-c",
    `echo $$ > /tmp/.sbx-${id}; bash -c "$0"; r=$?; rm -f /tmp/.sbx-${id}; exit $r`,
    command,
  ];
}

export function killArgs(ws: string, id: string) {
  return [
    "exec",
    containerName(ws),
    "sh",
    "-c",
    // The tree, and its process group for what was orphaned (a fork bomb's
    // children), unless that group is init's.
    `k() { for c in $(pgrep -P "$1"); do k "$c"; done; kill -9 "$1" 2>/dev/null; }
p=$(cat /tmp/.sbx-${id} 2>/dev/null) || exit 0
g=$(ps -o pgid= -p "$p" | tr -d ' ')
[ -n "$g" ] && [ "$g" != "$(ps -o pgid= -p 1 | tr -d ' ')" ] && kill -9 -- "-$g" 2>/dev/null
k "$p"; rm -f /tmp/.sbx-${id}; exit 0`,
  ];
}

export const readArgs = (ws: string, path: string) => [
  "exec",
  containerName(ws),
  "cat",
  "--",
  path,
];

export const writeArgs = (ws: string, path: string) => [
  "exec",
  "-i",
  containerName(ws),
  "sh",
  "-c",
  'mkdir -p -- "$(dirname -- "$1")" && cat > "$1"',
  "sh",
  path,
];

export const listArgs = (ws: string, path: string) => [
  "exec",
  containerName(ws),
  "find",
  path,
  "-mindepth",
  "1",
  "-maxdepth",
  "1",
  "-printf",
  "%y\\t%s\\t%T@\\t%f\\n",
];

export function parseList(out: string) {
  return out
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [y, size, mtime, ...name] = line.split("\t");
      return {
        name: name.join("\t"),
        type: y === "d" ? "dir" : y === "l" ? "link" : "file",
        size: Number(size),
        mtime: Math.round(Number(mtime) * 1000),
      };
    });
}

type Done = { code: number; out: string; err: string };

function collect(child: ChildProcess, input?: IncomingMessage): Promise<Done> {
  return new Promise((resolve) => {
    let out = "";
    let err = "";
    child.stdout?.on("data", (d) => (out += d));
    child.stderr?.on("data", (d) => (err += d));
    child.on("error", (e) => resolve({ code: -1, out, err: String(e) }));
    child.on("close", (code) => resolve({ code: code ?? -1, out, err }));
    if (input && child.stdin) {
      const stdin = child.stdin;
      // docker can exit before the body is all read (the path is not
      // writable): its stderr is the answer, so the EPIPE is not an error.
      stdin.on("error", () => {});
      child.on("close", () => {
        input.unpipe(stdin);
        input.resume();
      });
      // The caller went away mid-upload: cat would wait for the rest forever.
      input.on("close", () => !input.complete && child.kill("SIGKILL"));
      input.pipe(stdin);
    } else child.stdin?.end();
  });
}

const sameSecret = (a: string, b: string) =>
  timingSafeEqual(
    createHash("sha256").update(a).digest(),
    createHash("sha256").update(b).digest()
  );

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<any> {
  let s = "";
  for await (const c of req) s += c;
  return s ? JSON.parse(s) : {};
}

export function createSandboxd(cfg: Config, spawn: Spawn = nodeSpawn) {
  const lastUsed = new Map<string, number>();
  const busy = new Map<string, number>();
  const starting = new Map<string, Promise<void>>();

  const run = (cmd: string, args: string[], input?: IncomingMessage) =>
    collect(spawn(cmd, args), input);
  const docker = (args: string[], input?: IncomingMessage) =>
    run("docker", args, input);

  async function start(ws: string) {
    const name = containerName(ws);
    const state = await docker(["inspect", "-f", "{{.State.Running}}", name]);
    if (state.code === 0 && state.out.trim() === "true") return;
    // The mount is gone after a reboot: mount again before (re)starting.
    const [cmd, args] = volumeCommand(ws, cfg);
    const vol = await run(cmd, args);
    if (vol.code !== 0) throw new Error(`volume: ${vol.err.trim()}`);
    const up =
      state.code === 0
        ? await docker(["start", name])
        : await docker(runArgs(ws, cfg));
    if (up.code !== 0) throw new Error(`start: ${up.err.trim()}`);
  }

  /** Running, with one start at a time per workspace. */
  async function ensure(ws: string) {
    let p = starting.get(ws);
    if (!p) {
      p = start(ws).finally(() => starting.delete(ws));
      starting.set(ws, p);
    }
    await p;
  }

  /** Marks the workspace in use for as long as `fn` runs. */
  async function using<T>(ws: string, fn: () => Promise<T>): Promise<T> {
    busy.set(ws, (busy.get(ws) ?? 0) + 1);
    lastUsed.set(ws, Date.now());
    try {
      await ensure(ws);
      return await fn();
    } finally {
      busy.set(ws, (busy.get(ws) ?? 1) - 1);
      lastUsed.set(ws, Date.now());
    }
  }

  function exec(ws: string, req: IncomingMessage, res: ServerResponse) {
    return using(ws, async () => {
      const body = await readJson(req);
      if (typeof body.command !== "string" || !body.command)
        return json(res, 400, { error: "command is required" });
      const cwd = validPath(body.cwd) ? body.cwd : "/workspace";
      const id = randomUUID();
      const child = spawn("docker", execArgs(ws, id, body.command, cwd));
      res.writeHead(200, { "content-type": "application/x-ndjson" });
      const frame = (d: Buffer) =>
        res.write(`${JSON.stringify({ data: d.toString("base64") })}\n`);
      child.stdout?.on("data", frame);
      child.stderr?.on("data", frame);
      let finished = false;
      // The caller went away (abort, timeout): docker exec alone would leave
      // the command running in the container.
      // When even that can't start (no pids left), the container is killed;
      // the volume stays and the next call starts it again.
      res.on("close", () => {
        if (finished) return;
        child.kill("SIGKILL");
        void docker(killArgs(ws, id)).then(
          (k) => k.code !== 0 && docker(["kill", containerName(ws)])
        );
      });
      const code = await new Promise<number>((resolve) => {
        child.on("error", () => resolve(-1));
        child.on("close", (c) => resolve(c ?? -1));
      });
      finished = true;
      res.end(`${JSON.stringify({ exitCode: code })}\n`);
    });
  }

  function read(ws: string, path: string, res: ServerResponse) {
    return using(ws, async () => {
      const child = spawn("docker", readArgs(ws, path));
      let err = "";
      child.stderr?.on("data", (d) => (err += d));
      child.stdout?.on("data", (d: Buffer) => {
        if (!res.headersSent)
          res.writeHead(200, { "content-type": "application/octet-stream" });
        res.write(d);
      });
      const code = await new Promise<number>((resolve) => {
        child.on("error", () => resolve(-1));
        child.on("close", (c) => resolve(c ?? -1));
      });
      if (code === 0) {
        if (!res.headersSent)
          res.writeHead(200, { "content-type": "application/octet-stream" });
        res.end();
      } else if (!res.headersSent) {
        json(res, 404, { error: err.trim() || `cannot read ${path}` });
      } else res.destroy();
    });
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    try {
      const secret = req.headers["x-sandbox-secret"];
      if (typeof secret !== "string" || !sameSecret(secret, cfg.secret))
        return json(res, 401, { error: "unauthorized" });
      const url = new URL(req.url ?? "/", "http://sandboxd");
      const ws = url.searchParams.get("workspace");
      const path = url.searchParams.get("path");
      if (!validWorkspace(ws)) return json(res, 400, { error: "bad workspace" });
      const route = `${req.method} ${url.pathname}`;
      if (route === "POST /exec") return await exec(ws, req, res);
      if (route === "POST /stop") {
        lastUsed.delete(ws);
        const r = await docker(["stop", "-t", "5", containerName(ws)]);
        return json(res, 200, { ok: r.code === 0 });
      }
      if (!["GET /read", "PUT /write", "GET /list"].includes(route))
        return json(res, 404, { error: "no such route" });
      if (!validPath(path))
        return json(res, 400, { error: "path must be absolute" });
      if (route === "GET /read") return await read(ws, path, res);
      if (route === "PUT /write")
        return await using(ws, async () => {
          const r = await docker(writeArgs(ws, path), req);
          // Cut off mid-upload: don't leave half a file.
          if (!req.complete) await docker(["exec", containerName(ws), "rm", "-f", "--", path]);
          json(res, r.code === 0 ? 200 : 400, r.code === 0 ? { ok: true } : { error: r.err.trim() });
        });
      return await using(ws, async () => {
        const r = await docker(listArgs(ws, path));
        if (r.code !== 0) return json(res, 404, { error: r.err.trim() });
        json(res, 200, { entries: parseList(r.out) });
      });
    } catch (e) {
      if (!res.headersSent) json(res, 500, { error: String((e as Error).message ?? e) });
      else res.destroy();
    }
  }

  /** Stops what has been idle 15 minutes. The volume stays. */
  async function sweep(now = Date.now()) {
    for (const [ws, at] of lastUsed) {
      if ((busy.get(ws) ?? 0) > 0 || now - at < LIMITS.idleMs) continue;
      lastUsed.delete(ws);
      await docker(["stop", "-t", "5", containerName(ws)]);
    }
  }

  /** After a restart: running sandboxes get a fresh idle clock. */
  async function adopt() {
    const r = await docker([
      "ps",
      "--filter",
      "label=sandboxd=1",
      "--format",
      "{{.Names}}",
    ]);
    for (const name of r.out.split("\n").filter(Boolean))
      lastUsed.set(name.replace(/^sbx-/, ""), Date.now());
  }

  return { handle, sweep, adopt, lastUsed };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cfg = configFromEnv(process.env);
  const d = createSandboxd(cfg);
  await d.adopt();
  setInterval(() => void d.sweep(), 60_000);
  createServer((req, res) => void d.handle(req, res)).listen(
    cfg.port,
    cfg.host,
    () => console.log(`sandboxd on ${cfg.host}:${cfg.port}`)
  );
}
