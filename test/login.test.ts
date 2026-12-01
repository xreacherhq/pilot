import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import { authPath, configPath, defaultHost, readAuth, setHost } from "../src/cli/auth.js";
import { login } from "../src/cli/login.js";
import { tmp } from "./tmp.js";

beforeEach(() => {
  process.env.XREACHER_DIR = join(tmp("xr-auth-"), ".xreacher");
  mkdirSync(process.env.XREACHER_DIR);
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function server(polls: Response[]) {
  const calls: string[] = [];
  const f = (async (url: string, init: any) => {
    calls.push(`${init.method} ${url}${init.body ? ` ${init.body}` : ""}`);
    if (url.endsWith("/api/pilot/device"))
      return json({ deviceCode: "xdc_secret", userCode: "BCDF-GHJK", verificationPath: "/pilot/device", interval: 3, expiresIn: 600 });
    return polls.shift()!;
  }) as any;
  return { f, calls };
}

const quiet = { log: () => {}, open: () => {}, sleep: async () => {}, copy: () => false };

describe("xr login", () => {
  it("shows the code, polls, and keeps the token readable by the user only", async () => {
    const { f, calls } = server([json({ status: "pending" }), json({ token: "xrk_live_abc", email: "me@x.com" })]);
    const opened: string[] = [];
    const lines: string[] = [];
    const auth = await login("https://dev.x.test", { ...quiet, fetchImpl: f, open: (u) => opened.push(u), log: (l) => lines.push(l) });
    expect(opened).toEqual(["https://dev.x.test/pilot/device"]);
    expect(lines.join("\n")).toContain("BCDF-GHJK");
    expect(calls[1]).toBe('POST https://dev.x.test/api/pilot/device/token {"deviceCode":"xdc_secret"}');
    expect(auth).toEqual({ host: "https://dev.x.test", token: "xrk_live_abc", email: "me@x.com" });
    expect(readAuth()).toEqual(auth);
    expect(statSync(authPath()).mode & 0o777).toBe(0o600);
  });

  it("copies the code when it can, so the browser only needs a paste", async () => {
    const copied: string[] = [];
    const lines: string[] = [];
    const copy = (t: string) => (copied.push(t), true);
    await login("https://x.test", { ...quiet, copy, fetchImpl: server([json({ token: "xrk_live_abc" })]).f, log: (l) => lines.push(l) });
    expect(copied).toEqual(["BCDF-GHJK"]);
    expect(lines.join("\n")).toContain("BCDF-GHJK (copied)");
    expect(lines.join("\n")).toContain("paste the code there");
  });

  it("says what is wrong when the server can't be reached or has no sign-in", async () => {
    const down = (async () => {
      throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    }) as any;
    await expect(login("http://127.0.0.1:1", { ...quiet, fetchImpl: down })).rejects.toThrow("Couldn't reach http://127.0.0.1:1 (ECONNREFUSED)");
    const missing = (async () => new Response("", { status: 404 })) as any;
    await expect(login("https://x.test", { ...quiet, fetchImpl: missing })).rejects.toThrow("https://x.test has no Pilot sign-in yet");
  });

  it("stops on a refusal or an expired code", async () => {
    await expect(login("https://x.test", { ...quiet, fetchImpl: server([json({ error: "access_denied" }, 400)]).f })).rejects.toThrow("refused");
    await expect(login("https://x.test", { ...quiet, fetchImpl: server([json({ error: "expired_token" }, 400)]).f })).rejects.toThrow("expired");
    expect(readAuth()).toBeNull();
  });
});

describe("the host xr signs in to", () => {
  const main = join(__dirname, "..", "dist", "cli", "main.js");
  const xr = (...args: string[]) => execFileSync(process.execPath, [main, ...args], { encoding: "utf8", env: { ...process.env, XREACHER_HOST: "" } }).trim();

  it("is XREACHER_HOST, else config.json's host, else xreacher.com", () => {
    const saved = process.env.XREACHER_HOST;
    delete process.env.XREACHER_HOST;
    expect(defaultHost()).toBe("https://xreacher.com");
    writeFileSync(configPath(), '{"host":"https://dev.x.test/"}');
    expect(defaultHost()).toBe("https://dev.x.test");
    process.env.XREACHER_HOST = "http://127.0.0.1:3001";
    expect(defaultHost()).toBe("http://127.0.0.1:3001");
    process.env.XREACHER_HOST = saved;
    if (saved === undefined) delete process.env.XREACHER_HOST;
  });

  it("changes with xr config host, keeping the rest of config.json", () => {
    writeFileSync(configPath(), '{"other":1}');
    expect(xr("config", "host", "https://xreacher.com/")).toBe("Host: https://xreacher.com. Run xr login to sign in there.");
    expect(JSON.parse(readFileSync(configPath(), "utf8"))).toEqual({ other: 1, host: "https://xreacher.com" });
    expect(xr("config", "host")).toBe("https://xreacher.com");
    for (const bad of ["xreacher.com", "https://a b", "https://x.com/path?q", "ftp://x.com"]) expect(() => setHost(bad), bad).toThrow("https://");
    expect(setHost("http://127.0.0.1:3001/")).toBe("http://127.0.0.1:3001");
    expect(xr("config")).toContain("xr config host <url>");
  });
});
