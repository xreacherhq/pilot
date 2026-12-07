import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { tmp } from "./tmp.js";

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
  it("streams a turn with bridge calls through the fence, and runs a shell loop without asking", async () => {
    const results = new Map<string, (r: any) => void>();
    const turns: any[] = [];
    const uploads: string[] = [];
    const server = createServer(async (req, res) => {
      if (req.headers.authorization !== "Bearer xrk_test") return res.writeHead(401).end("{}");
      if (req.url === "/api/agent/files") {
        // The workspace's files: one multipart file in, its line for Pilot out.
        let raw = "";
        for await (const c of req) raw += c;
        uploads.push(raw);
        return res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ id: "f1", name: "leads.csv", size: 22, note: "[file leads.csv · id f1 · 22 B]" }));
      }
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
      // A loop with $, a glob and a pipe: it runs, nobody is asked (print mode has no one to ask).
      const loop = await call("b3", "bash", { command: 'for f in *.csv; do echo "=== $f ==="; wc -l "$f" | cat; head -3 "$f"; echo; done' });
      const ran = !loop.isError && loop.text.includes("=== leads.csv ===") && loop.text.includes("Ann,@ann");
      // A file for the cloud goes up whole; one outside the folder or a secret does not; no terminal, no picker.
      const up = await call("b4", "upload", { path: "leads.csv" });
      const out = await call("b5", "upload", { path: "../elsewhere.csv" });
      const secret = await call("b6", "upload", { path: ".env" });
      const pick = await call("b7", "upload", {});
      const sent = !up.isError && up.text === "[file leads.csv · id f1 · 22 B]" && out.isError && secret.isError && pick.isError && pick.text.includes("no terminal");
      send({ type: "text", delta: `leads: ${csv.text.includes("Ann,@ann") ? "read" : "missing"}; env: ${env.isError ? "refused" : "LEAKED"}; loop: ${ran ? "ran" : `NOT RUN ${loop.text}`}; upload: ${sent ? "sent" : `WRONG ${up.text} | ${out.text} | ${secret.text} | ${pick.text}`}` });
      send({ type: "done", conversationId: "t1" });
      res.end();
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as any).port;

    const home = tmp("xr-e2e-");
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
    expect(out.stdout).toContain("leads: read; env: refused; loop: ran; upload: sent");
    // One upload reached the cloud, with the file's name and bytes and the login.
    expect(uploads).toHaveLength(1);
    expect(uploads[0]).toContain('filename="leads.csv"');
    expect(uploads[0]).toContain("Ann,@ann");
    expect(out.code).toBe(0);
    expect(turns).toEqual([{ message: "Import leads.csv", newThread: true, bridge: { cwd: expect.stringContaining("proj"), os: process.platform, tools: ["ls", "read", "write", "edit", "bash", "aliasmode", "local_browser", "upload"] } }]);
  }, 60_000);
});

describe("xr -p, logged out, on the user's own model", () => {
  it("is Xreacher Pilot with the outbound skills, not Pi's coding assistant", async () => {
    const requests: any[] = [];
    const server = createServer(async (req, res) => {
      requests.push(await body(req));
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const chunk = (delta: unknown, finish: string | null = null) =>
        res.write(`data: ${JSON.stringify({ id: "c1", object: "chat.completion.chunk", created: 0, model: "m", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      chunk({ role: "assistant", content: "I am Pilot." });
      chunk({}, "stop");
      res.end("data: [DONE]\n\n");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as any).port;
    const home = tmp("xr-local-");
    const agent = join(home, ".xreacher", "agent");
    mkdirSync(agent, { recursive: true });
    const models = { providers: { fake: { baseUrl: `http://127.0.0.1:${port}/v1`, api: "openai-completions", apiKey: "x", models: [{ id: "fake-model" }] } } };
    writeFileSync(join(agent, "models.json"), JSON.stringify(models));
    const run = () =>
      new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
        const child = spawn(process.execPath, [join(__dirname, "..", "dist", "cli", "main.js"), "--provider", "fake", "--model", "fake-model", "-p", "who are you?"], {
          cwd: home,
          stdio: ["ignore", "pipe", "pipe"],
          env: { ...process.env, HOME: home, PI_OFFLINE: "1", XREACHER_DIR: join(home, ".xreacher"), PI_CODING_AGENT_DIR: agent },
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
    const out = await run();
    expect(out.stdout).toContain("I am Pilot.");
    expect(out.code).toBe(0);
    const system = String(requests[0].messages[0].content);
    expect(requests[0].messages[0].role).toMatch(/system|developer/);
    expect(system).toContain("You are Xreacher Pilot");
    expect(system).not.toContain("running inside pi");
    expect(system).not.toContain("Pi documentation");
    expect(system).toContain("<name>copywriting</name>");
    expect(system).toContain("<name>x-limits</name>");
    // The user's own SYSTEM.md wins over ours.
    writeFileSync(join(agent, "SYSTEM.md"), "You are my own agent.");
    requests.length = 0;
    await run();
    server.close();
    expect(String(requests[0].messages[0].content)).toContain("You are my own agent.");
  }, 60_000);
});

describe("xr's own commands", () => {
  const main = join(__dirname, "..", "dist", "cli", "main.js");
  const xr = (args: string[], env: Record<string, string> = {}) => {
    const r = spawnSync(process.execPath, [main, ...args], { encoding: "utf8", env: { ...process.env, ...env } });
    return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
  };

  it("version prints this package's version, not Pi's, as a word or a flag", () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf8"));
    expect(execFileSync(process.execPath, [main, "--version"], { encoding: "utf8" }).trim()).toBe(pkg.version);
    expect(xr(["-v"]).out).toBe(pkg.version);
    // The word also says which build this is (a checkout has none recorded).
    expect(xr(["version"]).out).toMatch(new RegExp(`^${pkg.version.replace(/\./g, "\\.")} · build `));
  });

  it("help lists the commands, as a word or a flag", () => {
    for (const how of ["help", "--help", "-h"]) {
      const r = xr([how]);
      expect(r.code, how).toBe(0);
      for (const c of ["xr continue", "xr resume", "xr login", "xr logout", "xr whoami", "xr update", "xr config host", "xr version", "xr help"]) expect(r.out, `${how}: ${c}`).toContain(c);
    }
  });

  it("a mistyped command gets the list, not a chat with Pilot", () => {
    const r = xr(["hlep"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain(`xr doesn't know "hlep". Did you mean: xr help`);
    expect(r.err).toContain("xr login");
    expect(r.err).not.toContain("Inside xr");
  });

  it("config ask turns the question before risky commands on and off", () => {
    const env = { XREACHER_DIR: tmp("xr-config-") };
    expect(xr(["config", "ask"], env).out).toBe("off");
    expect(xr(["config", "ask", "on"], env).out).toBe("Pilot asks before a risky command (rm -r, sudo, git push and the like).");
    expect(xr(["config", "ask"], env).out).toBe("on");
    expect(xr(["config"], env).out).toContain("ask: on");
    expect(xr(["config", "ask", "off"], env).out).toBe("Pilot runs commands without asking.");
    expect(xr(["config", "ask"], env).out).toBe("off");
    expect(xr(["help"]).out).toContain("xr config ask on|off");
  });

  it("config autoupdate turns the background update off and on", () => {
    const env = { XREACHER_DIR: tmp("xr-config-") };
    expect(xr(["config", "autoupdate"], env).out).toBe("on");
    expect(xr(["config", "autoupdate", "off"], env).out).toBe("xr stays on this build until you run xr update.");
    expect(xr(["config", "autoupdate"], env).out).toBe("off");
    expect(xr(["config"], env).out).toContain("autoupdate: off");
    expect(xr(["config", "autoupdate", "on"], env).out).toBe("xr keeps itself up to date in the background.");
    expect(xr(["help"]).out).toContain("xr config autoupdate on|off");
  });

  it("whoami says who is signed in and which model answers", () => {
    const home = tmp("xr-who-");
    mkdirSync(join(home, "agent"));
    const env = { XREACHER_DIR: home, PI_CODING_AGENT_DIR: join(home, "agent") };
    expect(xr(["whoami"], env).out).toBe("Not signed in (local mode). Run xr login.\nModel: none yet (inside xr: /login for a key, /model to pick)");
    writeFileSync(join(home, "agent", "settings.json"), JSON.stringify({ defaultProvider: "anthropic", defaultModel: "claude-sonnet-5-5" }));
    expect(xr(["whoami"], env).out).toContain("Model: anthropic/claude-sonnet-5-5, on your own key");
    writeFileSync(join(home, "auth.json"), JSON.stringify({ host: "https://xreacher.com", token: "xrk_test", email: "me@x.com" }));
    expect(xr(["whoami"], env).out).toBe("me@x.com on https://xreacher.com\nModel: Xreacher Pilot, in your Xreacher workspace");
  });
});
