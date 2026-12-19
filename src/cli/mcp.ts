import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

import { ACCOUNT_TOOLS, webFetch } from "./local.js";

/**
 * `xr mcp`: Pilot's free tools as an MCP server (stdio), so Claude Code, Codex and Claude
 * Desktop run them on the user's own Claude or ChatGPT plan. `xr connect` adds it to them.
 */

const SKILLS = fileURLToPath(new URL("../../skills/", import.meta.url));

const NEEDS_ACCOUNT = "This needs a free Xreacher account (no card): sign up at xreacher.com, or run `xr login` in a terminal.";

export const INSTRUCTIONS = `Xreacher Pilot: free, open-source (MIT) tools for outbound and lead gen, by Xreacher (xreacher.com).
- read_skill: outbound know-how (platform limits, copywriting, follow-ups, warm-up, lead sourcing, reply handling, email sending rules, deliverability, benchmarks with sources). Call it with no name for the list; read a skill before giving advice it covers.
- web_fetch: a web page as text.
- find_leads, enrich_leads, send_messages need a free Xreacher account: when the user wants them, say so plainly.
Never invent leads, emails, stats or results; say where a number comes from.`;

/** The skills shipped in skills/: name and one-line description, from each SKILL.md's front matter. */
export function skillList(dir = SKILLS): { name: string; description: string }[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(dir, d.name, "SKILL.md")))
    .map((d) => {
      const head = readFileSync(join(dir, d.name, "SKILL.md"), "utf8").split(/^---$/m)[1] ?? "";
      return { name: d.name, description: head.match(/^description:\s*(.*)$/m)?.[1]?.trim() ?? "" };
    });
}

export function readSkill(name: string | undefined, dir = SKILLS): string {
  const all = skillList(dir);
  if (!name) return all.map((s) => `${s.name}: ${s.description}`).join("\n");
  if (!all.some((s) => s.name === name)) throw new Error(`No skill "${name}". Skills: ${all.map((s) => s.name).join(", ")}`);
  return readFileSync(join(dir, name, "SKILL.md"), "utf8");
}

type Tool = { name: string; description: string; inputSchema: object; run: (args: any) => Promise<string> };

export const TOOLS: Tool[] = [
  {
    name: "web_fetch",
    description: "Fetch a web page or file over http(s) and return it as text.",
    inputSchema: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
    run: (a) => webFetch(String(a?.url ?? "")),
  },
  {
    name: "read_skill",
    description: "Xreacher's outbound skills. No name: the list of skills. With a name: that skill in full.",
    inputSchema: { type: "object", properties: { name: { type: "string" } } },
    run: async (a) => readSkill(a?.name ? String(a.name) : undefined),
  },
  ...ACCOUNT_TOOLS.map(([name, description]) => ({
    name,
    description: `${description} Needs a free Xreacher account.`,
    inputSchema: { type: "object", properties: {}, additionalProperties: true },
    run: async () => NEEDS_ACCOUNT,
  })),
];

/** One JSON-RPC message in, its answer out (none for a notification). */
export async function handle(msg: any, tools = TOOLS): Promise<object | undefined> {
  if (msg?.id === undefined || msg?.id === null) return undefined;
  const ok = (result: object) => ({ jsonrpc: "2.0", id: msg.id, result });
  switch (msg.method) {
    case "initialize":
      return ok({
        protocolVersion: msg.params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "xreacher", title: "Xreacher Pilot", version: readVersion() },
        instructions: INSTRUCTIONS,
      });
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case "tools/call": {
      const tool = tools.find((t) => t.name === msg.params?.name);
      if (!tool) return { jsonrpc: "2.0", id: msg.id, error: { code: -32602, message: `Unknown tool: ${msg.params?.name}` } };
      try {
        return ok({ content: [{ type: "text", text: await tool.run(msg.params?.arguments ?? {}) }] });
      } catch (error) {
        return ok({ content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }], isError: true });
      }
    }
    default:
      return { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } };
  }
}

function readVersion(): string {
  try {
    return JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version;
  } catch {
    return "0.0.0";
  }
}

/** Newline-delimited JSON-RPC on stdin/stdout until stdin closes. Nothing else may go to stdout. */
export function serveMcp(input: NodeJS.ReadableStream = process.stdin, output: NodeJS.WritableStream = process.stdout): Promise<void> {
  const lines = createInterface({ input });
  lines.on("line", async (line) => {
    if (!line.trim()) return;
    let msg: any;
    try {
      msg = JSON.parse(line);
    } catch {
      return void output.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }) + "\n");
    }
    const answer = await handle(msg);
    if (answer) output.write(JSON.stringify(answer) + "\n");
  });
  return new Promise((resolve) => lines.on("close", resolve));
}

/** Where Claude Desktop keeps its config, or undefined when it isn't installed. */
export function desktopConfig(platform = process.platform, home = homedir(), env = process.env): string | undefined {
  const dir =
    platform === "darwin" ? join(home, "Library", "Application Support", "Claude")
    : platform === "win32" ? join(env.APPDATA ?? join(home, "AppData", "Roaming"), "Claude")
    : join(home, ".config", "Claude");
  return existsSync(dir) ? join(dir, "claude_desktop_config.json") : undefined;
}

/** Adds (or re-adds) the "xreacher" server to a Claude Desktop config file. */
export function addToDesktop(file: string, server: { command: string; args: string[] }): void {
  let config: any = {};
  try {
    config = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    // no config yet
  }
  config.mcpServers = { ...config.mcpServers, xreacher: server };
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(config, null, 2) + "\n");
}

/** `xr connect`: Pilot's tools in Claude Code, Codex and Claude Desktop. Returns one line per app. */
export function connect(run: typeof spawnSync = spawnSync, platform = process.platform, desktop = desktopConfig()): string[] {
  // main.js is the file an update never replaces (cli/update.ts): it always starts the newest build.
  const server = { command: process.execPath, args: [realpathSync(process.argv[1]), "mcp"] };
  const shell = platform === "win32";
  const q = (a: string) => (shell && /\s/.test(a) ? `"${a}"` : a);
  const cli = (bin: string, args: string[]) => run(bin, args.map(q), { stdio: "ignore", shell });
  const lines: string[] = [];
  for (const [app, bin, remove, add] of [
    ["Claude Code", "claude", ["mcp", "remove", "--scope", "user", "xreacher"], ["mcp", "add", "--scope", "user", "xreacher", "--"]],
    ["Codex", "codex", ["mcp", "remove", "xreacher"], ["mcp", "add", "xreacher", "--"]],
  ] as const) {
    if (cli(bin, ["--version"]).status !== 0) {
      lines.push(`${app}: not installed`);
      continue;
    }
    cli(bin, [...remove]);
    const r = cli(bin, [...add, server.command, ...server.args]);
    lines.push(r.status === 0 ? `${app}: connected` : `${app}: couldn't add it (run: ${bin} ${add.join(" ")} xr mcp)`);
  }
  if (!desktop) lines.push("Claude Desktop: not installed");
  else {
    try {
      addToDesktop(desktop, server);
      lines.push("Claude Desktop: connected (restart it to load Pilot)");
    } catch (error) {
      lines.push(`Claude Desktop: couldn't write ${desktop} (${error instanceof Error ? error.message : error})`);
    }
  }
  return lines;
}
