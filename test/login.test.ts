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

/** A fake server: GET on the token endpoint is 405 (it exists), each POST takes the next answer. */
function server(answers: Response[]) {
  const calls: string[] = [];
  const f = (async (url: string, init: any) => {
    calls.push(`${init.method} ${url}${init.body ? ` ${init.body}` : ""}`);
    if (init.method === "GET") return new Response("", { status: 405 });
    return answers.shift()!;
  }) as any;
  return { f, calls };
}

/** Pastes these, in order (then gives up). */
const paste = (...codes: string[]) => async () => codes.shift() ?? null;
const quiet = { log: () => {}, open: () => {}, show: () => {}, wrong: () => {} };

describe("xr login", () => {
  it("opens the code page, trades the pasted code for a token and keeps it readable by the user only", async () => {
    const { f, calls } = server([json({ token: "xrk_live_abc", email: "me@x.com" })]);
    const opened: string[] = [];
    const auth = await login("https://dev.x.test", { ...quiet, fetchImpl: f, open: (u) => opened.push(u), ask: paste(" bcdf-ghjk-lmnp-qrst \n") });
    expect(opened).toEqual(["https://dev.x.test/pilot/device"]);
    expect(calls).toEqual(["GET https://dev.x.test/api/pilot/device/token", 'POST https://dev.x.test/api/pilot/device/token {"code":"bcdf-ghjk-lmnp-qrst"}']);
    expect(auth).toEqual({ host: "https://dev.x.test", token: "xrk_live_abc", email: "me@x.com" });
    expect(readAuth()).toEqual(auth);
    expect(statSync(authPath()).mode & 0o777).toBe(0o600);
  });

  it("asks again after a wrong or used code, and stops when nothing is pasted", async () => {
    const said: string[] = [];
    const { f } = server([json({ error: "invalid_code" }, 400), json({ token: "xrk_live_2", email: "" })]);
    const auth = await login("https://x.test", { ...quiet, fetchImpl: f, wrong: (w) => said.push(w), ask: paste("OLD", "NEW") });
    expect(said).toEqual(["That code didn't work: each one works once, for 10 minutes. Refresh the page and paste the new code."]);
    expect(auth.token).toBe("xrk_live_2");
    await expect(login("https://x.test", { ...quiet, fetchImpl: server([]).f, ask: paste() })).rejects.toThrow("No code pasted");
  });

  it("says what is wrong when the server can't be reached or has no sign-in", async () => {
    const down = (async () => {
      throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    }) as any;
    await expect(login("http://127.0.0.1:1", { ...quiet, fetchImpl: down, ask: paste("X") })).rejects.toThrow("Couldn't reach http://127.0.0.1:1 (ECONNREFUSED)");
    const missing = (async () => new Response("", { status: 404 })) as any;
    await expect(login("https://x.test", { ...quiet, fetchImpl: missing, ask: paste("X") })).rejects.toThrow("https://x.test has no Pilot sign-in yet");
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
