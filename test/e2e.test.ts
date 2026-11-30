import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * The built CLI (dist/, `npm run build` first), logged in against a fake cloud
 * on localhost, in Pi's print mode: a turn streams, the cloud reads a file
 * through the bridge, and a read of .env is refused by the fence.
 */

const body = async (req: IncomingMessage) => {
  let s = "";
  for await (const c of req) s += c;
  return JSON.parse(s || "{}");
};

describe("xr -p, logged in, against a fake cloud", () => {
  it("streams a turn with two bridge calls through the fence", async () => {
    const results = new Map<string, (r: any) => void>();
    const turns: any[] = [];
    const server = createServer(async (req, res) => {
      if (req.headers.authorization !== "Bearer xrk_test") return res.writeHead(401).end("{}");
      if (req.url === "/api/pilot/cli/bridge") {
        const r = await body(req);
        results.get(r.id)?.(r);
        return res.writeHead(200).end('{"ok":true}');
      }
      turns.push(await body(req));
      res.writeHead(200, { "Content-Type": "application/x-ndjson" });
      const send = (e: unknown) => res.write(`${JSON.stringify(e)}\n`);
      const call = (id: string, tool: string, args: unknown) =>
        new Promise<any>((resolve) => {
          results.set(id, resolve);
          send({ type: "bridge", id, tool, args });
        });
      send({ type: "text", delta: "Reading it. " });
      const csv = await call("b1", "read", { path: "leads.csv" });
      const env = await call("b2", "read", { path: ".env" });
      send({ type: "text", delta: `leads: ${csv.text.includes("Ann,@ann") ? "read" : "missing"}; env: ${env.isError ? "refused" : "LEAKED"}` });
      send({ type: "done", conversationId: "t1" });
      res.end();
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as any).port;

    const home = mkdtempSync(join(tmpdir(), "xr-e2e-"));
    const dir = join(home, "proj");
    mkdirSync(join(home, ".xreacher"), { recursive: true });
    mkdirSync(dir);
    writeFileSync(join(home, ".xreacher", "auth.json"), JSON.stringify({ host: `http://127.0.0.1:${port}`, token: "xrk_test", email: "me@x.com" }));
    writeFileSync(join(dir, "leads.csv"), "name,handle\nAnn,@ann\n");
    writeFileSync(join(dir, ".env"), "SECRET=nope\n");

    const out = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
      const child = spawn(process.execPath, [join(__dirname, "..", "dist", "cli", "main.js"), "-p", "Import leads.csv"], {
        cwd: dir,
        // An open stdin is read as more prompt (Pi's print mode).
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, HOME: home, PI_OFFLINE: "1", XREACHER_DIR: join(home, ".xreacher"), PI_CODING_AGENT_DIR: join(home, ".xreacher", "agent") },
      });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      const kill = setTimeout(() => child.kill(), 30_000);
      child.on("close", (code) => {
        clearTimeout(kill);
        resolve({ code, stdout, stderr });
      });
    });
    server.close();

    expect(out.stderr).toBe("");
    expect(out.stdout).toContain("leads: read; env: refused");
    expect(out.code).toBe(0);
    expect(turns).toEqual([{ message: "Import leads.csv", bridge: { cwd: expect.stringContaining("proj"), os: process.platform, tools: ["ls", "read", "write", "edit", "bash", "aliasmode"] } }]);
  }, 60_000);
});

describe("xr --version", () => {
  it("prints this package's version, not Pi's", () => {
    const main = join(__dirname, "..", "dist", "cli", "main.js");
    const pkg = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf8"));
    expect(execFileSync(process.execPath, [main, "--version"], { encoding: "utf8" }).trim()).toBe(pkg.version);
  });
});
