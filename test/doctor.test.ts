import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

process.env.XREACHER_DIR = mkdtempSync(join(tmpdir(), "xr-doctor-"));
process.env.XR_NO_SENDER = "1";
const { buildCheck, connectChecks, dbChecks, hostCheck, nodeCheck, pathCheck, report, searchCheck, signInCheck, writableCheck } = await import("../src/cli/doctor.js");
const { tmp } = await import("./tmp.js");

describe("xr doctor", () => {
  it("checks Node and names the build", () => {
    expect(["22.19.0", "22.20.1", "24.1.0"].map((v) => nodeCheck(v).ok)).toEqual([true, true, true]);
    expect(["22.18.9", "20.11.0"].map((v) => nodeCheck(v).ok)).toEqual([false, false]);
    expect(buildCheck("0.1.0", { commit: "a".repeat(40), date: "2026-12-23T00:00:00Z" }).line).toBe("xr 0.1.0, build aaaaaaa of 2026-12-23");
  });

  it("finds xr on the PATH", () => {
    const bin = tmp("xr-bin-");
    expect(pathCheck(`/nowhere:${bin}`, "linux").ok).toBe(false);
    writeFileSync(join(bin, "xr"), "");
    expect(pathCheck(`/nowhere:${bin}`, "linux").ok).toBe(true);
  });

  it("knows a writable folder from a locked one", () => {
    const dir = tmp("xr-cfg-");
    expect(writableCheck(join(dir, "new")).ok).toBe(true);
    const locked = join(dir, "locked");
    mkdirSync(locked);
    chmodSync(locked, 0o500);
    // root writes anywhere: then there is nothing to test.
    if (process.getuid?.() !== 0) expect(writableCheck(locked)).toMatchObject({ ok: false, fix: expect.stringContaining("chown") });
  });

  it("signed in is fine; local mode needs a model", () => {
    const agent = tmp("xr-agent-");
    expect(signInCheck({ host: "https://xreacher.com", token: "t", email: "me@x.com" }, agent).ok).toBe(true);
    expect(signInCheck(null, agent)).toMatchObject({ ok: false, fix: expect.stringContaining("xr login") });
    writeFileSync(join(agent, "settings.json"), JSON.stringify({ defaultProvider: "anthropic", defaultModel: "claude-x" }));
    expect(signInCheck(null, agent)).toMatchObject({ ok: true, line: expect.stringContaining("anthropic/claude-x") });
  });

  it("opens the database and counts mailboxes", () => {
    const checks = dbChecks(join(process.env.XREACHER_DIR!, "pilot.db"));
    expect(checks.map((c) => c.ok)).toEqual([true, true]);
    expect(checks[1].line).toContain("Mailboxes: 0");
  });

  it("checks xr connect only in the apps that are installed", () => {
    const home = tmp("xr-home-");
    expect(connectChecks(home, undefined, {})).toEqual([]);
    writeFileSync(join(home, ".claude.json"), JSON.stringify({ mcpServers: { other: {} } }));
    mkdirSync(join(home, ".codex"));
    writeFileSync(join(home, ".codex", "config.toml"), '[mcp_servers.xreacher]\ncommand = "node"\n');
    const desktop = join(home, "claude_desktop_config.json");
    writeFileSync(desktop, JSON.stringify({ mcpServers: { xreacher: { command: "node" } } }));
    expect(connectChecks(home, desktop, {}).map((c) => [c.line, c.ok])).toEqual([
      ["Claude Code: Pilot's tools not connected", false],
      ["Codex: Pilot's tools connected", true],
      ["Claude Desktop: Pilot's tools connected", true],
    ]);
  });

  it("web search and xreacher.com: a failure says what to do", async () => {
    const page = '<div class="result results_links"><a class="result__a" href="https://x.com/a">A</a><a class="result__snippet">s</a></div>';
    const up = (async () => new Response(page, { status: 200 })) as any;
    const down = (async () => Promise.reject(new Error("timeout"))) as any;
    expect((await searchCheck(up)).ok).toBe(true);
    expect(await searchCheck(down)).toMatchObject({ ok: false, fix: expect.stringContaining("serper_api_key") });
    expect((await hostCheck("https://xreacher.com", up)).line).toBe("xreacher.com is reachable");
    expect((await hostCheck("https://xreacher.com", (async () => new Response("", { status: 502 })) as any)).ok).toBe(false);
  });

  it("prints a ✓ or ✗ per line, the fix under each ✗, and fails if any did", () => {
    expect(report([{ ok: true, line: "a" }])).toEqual({ text: "✓ a", ok: true });
    expect(report([{ ok: true, line: "a" }, { ok: false, line: "b", fix: "do c" }])).toEqual({ text: "✓ a\n✗ b\n    fix: do c", ok: false });
  });
});
