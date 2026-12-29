import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

import { openDb } from "../free/db.js";
import { anyfetchBin, webSearch } from "../free/web.js";
import { type Auth, configDir, defaultHost, readAuth } from "./auth.js";
import { whoami } from "./commands.js";
import { desktopConfig } from "./mcp.js";
import { type Build, thisBuild } from "./update.js";

/** `xr doctor`: one line per thing xr needs, and for each one that's wrong, the fix. */

export type Check = { ok: boolean; line: string; fix?: string };

const SEARCH_FIX = "the search engines refuse this IP address: run xr login (free; searches go through Xreacher), or inside xr ask Pilot to set_key serper_api_key (serper.dev, 2,500 free searches, no card)";

export function nodeCheck(version = process.versions.node): Check {
  const [major, minor] = version.split(".").map(Number);
  const ok = major > 22 || (major === 22 && minor >= 19);
  return { ok, line: `Node ${version}`, fix: "install Node 22.19 or newer (nodejs.org), then run the installer again" };
}

export const buildCheck = (version: string, build: Build | null): Check => ({
  ok: true,
  line: `xr ${version}, ${build ? `build ${build.commit.slice(0, 7)} of ${build.date.slice(0, 10)}` : "build not recorded (a checkout, or an older install)"}`,
});

export function pathCheck(path = process.env.PATH ?? "", platform = process.platform): Check {
  const names = platform === "win32" ? ["xr.cmd", "xr.exe", "xr"] : ["xr"];
  const ok = path.split(delimiter).some((dir) => dir && names.some((n) => existsSync(join(dir, n))));
  return { ok, line: ok ? "xr is on the PATH" : "xr is not on the PATH", fix: "open a new terminal; if it's still missing, run the installer again (or npm install -g xreacher)" };
}

export function writableCheck(dir: string): Check {
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const probe = join(dir, `.doctor-${process.pid}`);
    writeFileSync(probe, "");
    rmSync(probe);
    return { ok: true, line: `${dir} is writable` };
  } catch {
    return { ok: false, line: `${dir} is not writable`, fix: `give your user ownership of it: sudo chown -R $USER ${dir}` };
  }
}

/** Signed in, or local mode with a model picked (what xr whoami says). */
export function signInCheck(auth: Auth | null, agentDir: string): Check {
  const [who, model] = whoami(auth, agentDir).split("\n");
  if (auth) return { ok: true, line: `Signed in: ${who}` };
  const ok = !model.includes("none yet");
  return { ok, line: `Local mode (not signed in). ${model}`, fix: "run xr login (free), or inside xr: /login for a model key, then /model" };
}

/** The lead database opens, and how many mailboxes are in it (none is fine: not everyone sends email from here). */
export function dbChecks(file: string): Check[] {
  try {
    const n = Number(openDb(file).prepare("SELECT COUNT(*) n FROM mailboxes").get()?.n ?? 0);
    return [
      { ok: true, line: `${file} opens` },
      { ok: true, line: `Mailboxes: ${n}${n ? "" : " (to send email: ask Pilot to add your mailbox)"}` },
    ];
  } catch (error) {
    return [{ ok: false, line: `${file} doesn't open (${error instanceof Error ? error.message : error})`, fix: `move it aside (mv ${file} ${file}.bak) and run xr again` }];
  }
}

const has = (file: string, test: (text: string) => boolean) => {
  try {
    return test(readFileSync(file, "utf8"));
  } catch {
    return false;
  }
};

/** Whether xr connect added Pilot to each app that is installed (read the way mcp.ts writes them). */
export function connectChecks(home = homedir(), desktop?: string, env = process.env): Check[] {
  const json = (text: string) => !!JSON.parse(text)?.mcpServers?.xreacher;
  const codex = env.CODEX_HOME || join(home, ".codex");
  const apps: [string, boolean, boolean][] = [
    ["Claude Code", existsSync(join(home, ".claude.json")) || existsSync(join(home, ".claude")), has(join(home, ".claude.json"), json)],
    ["Codex", existsSync(codex), has(join(codex, "config.toml"), (t) => /^\[mcp_servers\.["']?xreacher["']?\]/m.test(t))],
    ["Claude Desktop", !!desktop, !!desktop && has(desktop, json)],
  ];
  return apps.filter(([, installed]) => installed).map(([app, , ok]) => ({ ok, line: `${app}: ${ok ? "Pilot's tools connected" : "Pilot's tools not connected"}`, fix: "run xr connect" }));
}

/** A fetch that gives up after a few seconds, whatever the caller asked for. */
const quick = (f: typeof fetch, ms: number): typeof fetch => ((url: any, init: RequestInit = {}) => f(url, { ...init, signal: AbortSignal.timeout(ms) })) as typeof fetch;

export async function searchCheck(f: typeof fetch = fetch, ms = 6000): Promise<Check> {
  try {
    await webSearch("xreacher", 1, quick(f, ms));
    return { ok: true, line: anyfetchBin() ? "Web search works" : "Web search works (without anyfetch: it has no build for this platform, so blocked sites stay blocked)" };
  } catch {
    return { ok: false, line: "Web search is blocked or slow from this computer", fix: SEARCH_FIX };
  }
}

export async function hostCheck(host: string, f: typeof fetch = fetch, ms = 6000): Promise<Check> {
  try {
    const res = await f(host, { method: "HEAD", signal: AbortSignal.timeout(ms) });
    if (res.status >= 500) throw new Error();
    return { ok: true, line: `${new URL(host).host} is reachable` };
  } catch {
    return { ok: false, line: `${host} can't be reached`, fix: "check your internet connection, VPN or firewall (and xr config host)" };
  }
}

/** The checklist as text; ok is false when any line failed. */
export function report(checks: Check[]): { text: string; ok: boolean } {
  const text = checks.map((c) => (c.ok ? `✓ ${c.line}` : `✗ ${c.line}\n    fix: ${c.fix}`)).join("\n");
  return { text, ok: checks.every((c) => c.ok) };
}

/** Every check, in order; the network ones at the same time. */
export async function doctor(version: string): Promise<{ text: string; ok: boolean }> {
  const dir = configDir();
  const agentDir = process.env.PI_CODING_AGENT_DIR ?? join(dir, "agent");
  const net = Promise.all([searchCheck(), hostCheck(defaultHost())]);
  const local = [nodeCheck(), buildCheck(version, thisBuild()), pathCheck(), writableCheck(dir), signInCheck(readAuth(), agentDir), ...dbChecks(join(dir, "pilot.db")), ...connectChecks(homedir(), desktopConfig())];
  return report([...local, ...(await net)]);
}
