import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import { authPath, readAuth } from "../src/cli/auth.js";
import { login } from "../src/cli/login.js";

beforeEach(() => {
  process.env.XREACHER_DIR = join(mkdtempSync(join(tmpdir(), "xr-auth-")), ".xreacher");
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

const quiet = { log: () => {}, open: () => {}, sleep: async () => {} };

describe("xr login", () => {
  it("shows the code, polls, and keeps the token readable by the user only", async () => {
    const { f, calls } = server([json({ status: "pending" }), json({ token: "xrk_live_abc", email: "me@x.com" })]);
    const opened: string[] = [];
    const lines: string[] = [];
    const auth = await login("https://dev.x.test", { ...quiet, fetchImpl: f, open: (u) => opened.push(u), log: (l) => lines.push(l) });
    expect(opened).toEqual(["https://dev.x.test/pilot/device?code=BCDF-GHJK"]);
    expect(lines.join("\n")).toContain("BCDF-GHJK");
    expect(calls[1]).toBe('POST https://dev.x.test/api/pilot/device/token {"deviceCode":"xdc_secret"}');
    expect(auth).toEqual({ host: "https://dev.x.test", token: "xrk_live_abc", email: "me@x.com" });
    expect(readAuth()).toEqual(auth);
    expect(statSync(authPath()).mode & 0o777).toBe(0o600);
  });

  it("stops on a refusal or an expired code", async () => {
    await expect(login("https://x.test", { ...quiet, fetchImpl: server([json({ error: "access_denied" }, 400)]).f })).rejects.toThrow("refused");
    await expect(login("https://x.test", { ...quiet, fetchImpl: server([json({ error: "expired_token" }, 400)]).f })).rejects.toThrow("expired");
    expect(readAuth()).toBeNull();
  });
});
