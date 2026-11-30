import assert from "node:assert/strict";
import { spawn as nodeSpawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { createServer } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { PassThrough } from "node:stream";
import { after, before, beforeEach, test } from "node:test";

import {
  createSandboxd,
  execArgs,
  LIMITS,
  parseList,
  runArgs,
  volumeCommand,
  type Config,
} from "../server.ts";

const cfg: Config = {
  secret: "s3cret",
  host: "127.0.0.1",
  port: 0,
  dataDir: "/var/lib/sandboxd",
  image: "xreacher-sandbox:latest",
  network: "sbx-net",
  proxy: "http://172.30.0.2:3128",
};

type Reply = { code?: number; out?: string; err?: string; wait?: boolean };
let calls: { cmd: string; args: string[]; stdin: string; child: any }[] = [];
let reply: (cmd: string, args: string[]) => Reply = () => ({});
/** When set, a writer is this real shell script (for real pipes). */
let writer: string | null = null;

function fakeSpawn(cmd: string, args: string[]) {
  if (writer && args.includes("-i")) {
    const child = nodeSpawn("sh", ["-c", writer]);
    calls.push({ cmd, args, stdin: "", child });
    return child;
  }
  const child: any = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.stdin = new PassThrough();
  const call = { cmd, args, stdin: "", child };
  child.stdin.on("data", (d: Buffer) => (call.stdin += d));
  calls.push(call);
  const r = reply(cmd, args);
  child.finish = (code = r.code ?? 0) => {
    child.stdout.end();
    child.stderr.end();
    setImmediate(() => child.emit("close", code));
  };
  child.kill = () => child.finish(137);
  // A writer's stdin is read to the end first.
  const stdinEnded = new Promise((r) => child.stdin.on("end", r));
  setImmediate(() => {
    if (r.out) child.stdout.write(r.out);
    if (r.err) child.stderr.write(r.err);
    if (r.wait) return;
    if (args.includes("-i")) void stdinEnded.then(() => child.finish());
    else child.finish();
  });
  return child;
}

const d = createSandboxd(cfg, fakeSpawn as any);
let base = "";
const server = createServer((q, s) => void d.handle(q, s));
before(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  calls = [];
  d.lastUsed.clear();
  writer = null;
  // Running already, unless a test says otherwise.
  reply = (_c, a) => (a[0] === "inspect" ? { out: "true\n" } : {});
});

const call = (path: string, init: RequestInit = {}) =>
  fetch(`${base}${path}`, {
    ...init,
    headers: { "x-sandbox-secret": "s3cret", ...(init.headers ?? {}) },
  });
const dockerCalls = () =>
  calls.filter((c) => c.cmd === "docker").map((c) => c.args[0]);

test("refuses a wrong or missing secret", async () => {
  const r = await fetch(`${base}/exec?workspace=w1`, { method: "POST" });
  assert.equal(r.status, 401);
  const r2 = await call("/exec?workspace=w1", {
    method: "POST",
    headers: { "x-sandbox-secret": "nope" },
  });
  assert.equal(r2.status, 401);
  assert.equal(calls.length, 0);
});

test("refuses a bad workspace, a relative path and an unknown route", async () => {
  assert.equal((await call("/read?workspace=../x&path=/a")).status, 400);
  assert.equal((await call("/read?workspace=w1&path=a.txt")).status, 400);
  assert.equal((await call("/nope?workspace=w1")).status, 404);
  assert.equal(calls.length, 0);
});

test("first use makes the volume and runs the container", async () => {
  reply = (_c, a) => (a[0] === "inspect" ? { code: 1, err: "No such object" } : {});
  const r = await call("/list?workspace=w1&path=/workspace");
  assert.equal(r.status, 200);
  assert.equal(calls[1].cmd, "sh");
  assert.deepEqual(dockerCalls(), ["inspect", "run", "exec"]);
});

test("a stopped container is mounted again and started, not re-made", async () => {
  reply = (_c, a) => (a[0] === "inspect" ? { out: "false\n" } : {});
  await call("/list?workspace=w1&path=/workspace");
  assert.equal(calls[1].cmd, "sh");
  assert.deepEqual(dockerCalls(), ["inspect", "start", "exec"]);
});

test("two first requests start the container once", async () => {
  reply = (_c, a) => (a[0] === "inspect" ? { code: 1 } : {});
  await Promise.all([
    call("/list?workspace=w2&path=/workspace"),
    call("/list?workspace=w2&path=/workspace"),
  ]);
  assert.equal(dockerCalls().filter((c) => c === "run").length, 1);
});

test("a failed start says why", async () => {
  reply = (_c, a) =>
    a[0] === "inspect" ? { code: 1 } : a[0] === "run" ? { code: 125, err: "runsc missing" } : {};
  const r = await call("/list?workspace=w1&path=/workspace");
  assert.equal(r.status, 500);
  assert.match((await r.json()).error, /runsc missing/);
});

test("exec streams output frames, then the exit code", async () => {
  reply = (_c, a) =>
    a[0] === "inspect" ? { out: "true" } : a[0] === "exec" ? { out: "hi\n", err: "warn\n", code: 3 } : {};
  const r = await call("/exec?workspace=w1", {
    method: "POST",
    body: JSON.stringify({ command: "echo hi", cwd: "/workspace/x" }),
  });
  assert.equal(r.status, 200);
  const frames = (await r.text()).trim().split("\n").map((l) => JSON.parse(l));
  const text = frames
    .filter((f) => f.data)
    .map((f) => Buffer.from(f.data, "base64").toString())
    .join("");
  assert.equal(text, "hi\nwarn\n");
  assert.deepEqual(frames.at(-1), { exitCode: 3 });
  const ex = calls.find((c) => c.args[0] === "exec")!;
  assert.deepEqual(ex.args.slice(0, 4), ["exec", "-w", "/workspace/x", "sbx-w1"]);
  assert.equal(ex.args.at(-1), "echo hi");
});

test("exec without a command is refused", async () => {
  const r = await call("/exec?workspace=w1", { method: "POST", body: "{}" });
  assert.equal(r.status, 400);
});

test("a caller that goes away kills the command tree in the container", async () => {
  reply = (_c, a) =>
    a[0] === "inspect" ? { out: "true" } : a[0] === "exec" && a[1] === "-w" ? { out: "x", wait: true } : {};
  const ctrl = new AbortController();
  const r = await call("/exec?workspace=w1", {
    method: "POST",
    body: JSON.stringify({ command: "sleep 999" }),
    signal: ctrl.signal,
  });
  const reader = r.body!.getReader();
  await reader.read();
  ctrl.abort();
  await new Promise((s) => setTimeout(s, 50));
  const kill = calls.find((c) => c.args[0] === "exec" && c.args[2] === "sh");
  assert.ok(kill, "kill-tree exec ran");
  const id = /\.sbx-([0-9a-f-]+)/.exec(calls.find((c) => c.args[1] === "-w")!.args[6])![1];
  assert.match(kill.args.at(-1)!, new RegExp(`\\.sbx-${id}`));
});

test("when the kill can't run (no pids left), the container is killed", async () => {
  reply = (_c, a) =>
    a[0] === "inspect"
      ? { out: "true" }
      : a[0] === "exec" && a[1] === "-w"
        ? { out: "x", wait: true }
        : a[0] === "exec" && a[2] === "sh"
          ? { code: 126, err: "fork: resource unavailable" }
          : {};
  const ctrl = new AbortController();
  const r = await call("/exec?workspace=w1", {
    method: "POST",
    body: JSON.stringify({ command: ":(){ :|:& };:" }),
    signal: ctrl.signal,
  });
  await r.body!.getReader().read();
  ctrl.abort();
  await new Promise((s) => setTimeout(s, 50));
  assert.deepEqual(calls.at(-1)!.args, ["kill", "sbx-w1"]);
});

test("read returns the bytes, or 404 with the reason", async () => {
  reply = (_c, a) =>
    a[0] === "inspect" ? { out: "true" } : a[2] === "cat" ? { out: "a,b\n1,2\n" } : {};
  const r = await call("/read?workspace=w1&path=/workspace/a.csv");
  assert.equal(r.status, 200);
  assert.equal(await r.text(), "a,b\n1,2\n");
  assert.deepEqual(calls.at(-1)!.args, ["exec", "sbx-w1", "cat", "--", "/workspace/a.csv"]);

  reply = (_c, a) =>
    a[0] === "inspect" ? { out: "true" } : a[2] === "cat" ? { code: 1, err: "cat: /x: No such file" } : {};
  const r2 = await call("/read?workspace=w1&path=/x");
  assert.equal(r2.status, 404);
  assert.match((await r2.json()).error, /No such file/);
});

test("an empty file reads as empty", async () => {
  const r = await call("/read?workspace=w1&path=/workspace/empty");
  assert.equal(r.status, 200);
  assert.equal(await r.text(), "");
});

test("write pipes the body into the container", async () => {
  const r = await call("/write?workspace=w1&path=/workspace/d/a.txt", {
    method: "PUT",
    body: "hello",
  });
  assert.equal(r.status, 200);
  const w = calls.find((c) => c.args.includes("-i"))!;
  assert.equal(w.stdin, "hello");
  assert.equal(w.args.at(-1), "/workspace/d/a.txt");
});

test("a writer that exits before reading the body answers, and the server lives", async () => {
  writer = "echo 'sh: /etc/x: Read-only file system' >&2; exit 1";
  const r = await call("/write?workspace=w1&path=/etc/x", {
    method: "PUT",
    body: Buffer.alloc(12 * 1024 * 1024, 97),
  });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /Read-only/);
});

test("a caller that goes away mid-upload kills the writer and removes the half file", async () => {
  writer = "cat > /dev/null";
  const sock = connect(Number(new URL(base).port), "127.0.0.1");
  sock.write(
    "PUT /write?workspace=w1&path=/workspace/big.csv HTTP/1.1\r\nHost: x\r\nx-sandbox-secret: s3cret\r\nContent-Length: 10000000\r\n\r\n" +
      "a".repeat(5000)
  );
  await new Promise((s) => setTimeout(s, 100));
  sock.destroy();
  const w = calls.find((c) => c.args.includes("-i"))!;
  await new Promise((s) => w.child.on("close", s));
  await new Promise((s) => setTimeout(s, 50));
  assert.deepEqual(calls.at(-1)!.args, ["exec", "sbx-w1", "rm", "-f", "--", "/workspace/big.csv"]);
});

test("list parses find output", async () => {
  reply = (_c, a) =>
    a[0] === "inspect" ? { out: "true" } : a[2] === "find" ? { out: "f\t5\t1700000000.5\ta.csv\nd\t4096\t1700000001\tout\n" } : {};
  const r = await call("/list?workspace=w1&path=/workspace");
  assert.deepEqual((await r.json()).entries, [
    { name: "a.csv", type: "file", size: 5, mtime: 1700000000500 },
    { name: "out", type: "dir", size: 4096, mtime: 1700000001000 },
  ]);
});

test("stop stops the container and forgets its clock", async () => {
  d.lastUsed.set("w1", Date.now());
  const r = await call("/stop?workspace=w1", { method: "POST" });
  assert.deepEqual(await r.json(), { ok: true });
  assert.deepEqual(calls[0].args, ["stop", "-t", "5", "sbx-w1"]);
  assert.equal(d.lastUsed.has("w1"), false);
});

test("sweep stops only what has been idle 15 minutes", async () => {
  const now = Date.now();
  d.lastUsed.set("old", now - LIMITS.idleMs - 1);
  d.lastUsed.set("fresh", now - 60_000);
  await d.sweep(now);
  assert.deepEqual(calls.map((c) => c.args), [["stop", "-t", "5", "sbx-old"]]);
  assert.deepEqual([...d.lastUsed.keys()], ["fresh"]);
});

test("adopt gives running sandboxes a fresh clock", async () => {
  reply = () => ({ out: "sbx-a\nsbx-b\n" });
  await d.adopt();
  assert.deepEqual([...d.lastUsed.keys()].sort(), ["a", "b"]);
});

test("run args hold the limits, gVisor, no network but the proxy, the volume", () => {
  const a = runArgs("w1", cfg);
  for (const x of [
    "--runtime=runsc",
    "--cpus=1",
    "--memory=1g",
    "--memory-swap=1g",
    "--pids-limit=256",
    "--read-only",
    "no-new-privileges",
    "1000:1000",
    "/var/lib/sandboxd/mnt/w1:/workspace",
    "HTTPS_PROXY=http://172.30.0.2:3128",
  ])
    assert.ok(a.includes(x), x);
  assert.equal(a[a.indexOf("--network") + 1], "sbx-net");
  assert.equal(a[a.indexOf("--dns") + 1], "127.0.0.1");
  assert.ok(!a.includes("--privileged"));
});

test("the volume is a 5G ext4 loop file, made once", () => {
  const [cmd, args] = volumeCommand("w1", cfg);
  assert.equal(cmd, "sh");
  assert.match(args[1], /truncate -s 5G/);
  assert.match(args[1], /if \[ ! -f "\$img" \]/);
  assert.match(args[1], /mount -o loop/);
  assert.deepEqual(args.slice(3), ["/var/lib/sandboxd/volumes/w1.img", "/var/lib/sandboxd/mnt/w1"]);
});

test("exec passes the command as an argument, never spliced into the script", () => {
  const a = execArgs("w1", "id1", "echo '$HOME' ; rm x", "/workspace");
  assert.equal(a.at(-1), "echo '$HOME' ; rm x");
  assert.ok(!a.at(-2)!.includes("rm x"));
});

test("parseList keeps tabs in names", () => {
  assert.deepEqual(parseList("f\t1\t0\ta\tb\n")[0].name, "a\tb");
});
