import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";

import { describe, expect, it } from "vitest";

process.env.XREACHER_DIR = mkdtempSync(join(tmpdir(), "xr-mcp-"));
process.env.XR_NO_SENDER = "1";
const { addToDesktop, connect, handle, readSkill, serveMcp, skillList } = await import("../src/cli/mcp.js");

describe("xr mcp", () => {
  it("answers initialize with the client's version and our instructions", async () => {
    const r: any = await handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } });
    expect(r.result.protocolVersion).toBe("2025-03-26");
    expect(r.result.capabilities).toEqual({ tools: {} });
    expect(r.result.instructions).toContain("read_skill");
  });

  it("ignores notifications and refuses unknown methods", async () => {
    expect(await handle({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeUndefined();
    expect(((await handle({ jsonrpc: "2.0", id: 2, method: "resources/list" })) as any).error.code).toBe(-32601);
  });

  it("lists the tools and runs them; a failing tool is an error result", async () => {
    const list: any = await handle({ jsonrpc: "2.0", id: 3, method: "tools/list" });
    const names = list.result.tools.map((t: any) => t.name);
    for (const n of ["setup_status", "find_companies", "research_company", "queue_emails", "book_call", "xreacher_lead_database"]) expect(names).toContain(n);
    const leads: any = await handle({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "xreacher_lead_database", arguments: {} } });
    expect(leads.result.content[0].text).toContain("free Xreacher account");
    const bad: any = await handle({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "web_fetch", arguments: { url: "file:///etc/passwd" } } });
    expect(bad.result.isError).toBe(true);
  });

  it("reads the shipped skills", () => {
    const names = skillList().map((s) => s.name);
    expect(names).toContain("x-limits");
    expect(skillList().every((s) => s.description)).toBe(true);
    // Plain YAML: an unquoted ": " makes `npx skills` and other strict parsers skip the skill.
    expect(skillList().filter((s) => s.description.includes(": ")).map((s) => s.name)).toEqual([]);
    expect(readSkill(undefined)).toContain("x-limits: ");
    expect(readSkill("x-limits")).toContain("# X limits");
    expect(() => readSkill("../secrets")).toThrow("No skill");
  });

  it("serves newline-delimited JSON-RPC over stdio", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const done = serveMcp(input, output, false);
    let out = "";
    output.on("data", (d) => (out += d));
    input.write('{"jsonrpc":"2.0","id":1,"method":"ping"}\nnot json\n');
    input.end();
    await done;
    await new Promise((r) => setTimeout(r, 20));
    const lines = out.trim().split("\n").map((l) => JSON.parse(l));
    expect(lines).toContainEqual({ jsonrpc: "2.0", id: 1, result: {} });
    expect(lines).toContainEqual({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
  });
});

describe("xr connect", () => {
  it("keeps the rest of a Claude Desktop config", () => {
    const file = join(mkdtempSync(join(tmpdir(), "xr-")), "claude_desktop_config.json");
    writeFileSync(file, JSON.stringify({ theme: "dark", mcpServers: { other: { command: "x" } } }));
    addToDesktop(file, { command: "node", args: ["/xr/main.js", "mcp"] });
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
      theme: "dark",
      mcpServers: { other: { command: "x" }, xreacher: { command: "node", args: ["/xr/main.js", "mcp"] } },
    });
  });

  it("adds Pilot to the apps it finds", () => {
    const calls: string[] = [];
    const run = ((bin: string, args: string[]) => {
      calls.push(`${bin} ${args.join(" ")}`);
      return { status: bin === "claude" ? 0 : 1 };
    }) as any;
    expect(connect(run, "linux", undefined)).toEqual(["Claude Code: connected", "Codex: not installed", "Claude Desktop: not installed"]);
    expect(calls.some((c) => /^claude mcp add --scope user xreacher -- \S+ \S+ mcp$/.test(c))).toBe(true);
  });
});
