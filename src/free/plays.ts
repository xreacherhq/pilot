import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Plays: ready-made outbound recipes in plays/*.md (frontmatter, then the instructions for
 * Pilot with {{arg}} placeholders). `xr play` runs one; list_plays and get_play serve them to
 * Claude Code, Codex and Claude Desktop.
 */

export type Play = { name: string; title: string; description: string; args: string[]; channels: string[]; needs: "free" | "account"; body: string };

export const PLAYS = fileURLToPath(new URL("../../plays/", import.meta.url));

/** One play file, or null when its frontmatter has no name. */
export function parsePlay(text: string): Play | null {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return null;
  // A value, without a trailing "# comment".
  const field = (key: string) => m[1].match(new RegExp(`^${key}:[ \\t]*(.*)$`, "m"))?.[1].replace(/\s+#.*$/, "").trim() ?? "";
  const words = (key: string) => field(key).split(/\s+/).filter(Boolean);
  const name = field("name");
  if (!name) return null;
  return { name, title: field("title"), description: field("description"), args: words("args"), channels: words("channels"), needs: field("needs") === "account" ? "account" : "free", body: m[2].trim() };
}

export function playList(dir = PLAYS): Play[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((f) => parsePlay(readFileSync(join(dir, f), "utf8")))
    .filter((p): p is Play => !!p);
}

export const playUsage = (p: Play) => `xr play ${p.name}${p.args.map((a) => ` <${a}>`).join("")}`;

/**
 * The play's text with its placeholders filled, from values in order (extra words join the
 * last one: `xr play hiring-signal head of sales`) or by name. A missing one throws the usage.
 */
export function fillPlay(p: Play, values: string[] | Record<string, string>): string {
  const given = Array.isArray(values)
    ? Object.fromEntries(p.args.map((a, i) => [a, (i === p.args.length - 1 ? values.slice(i).join(" ") : values[i] ?? "").trim()]))
    : values;
  const missing = p.args.filter((a) => !String(given[a] ?? "").trim());
  if (missing.length) throw new Error(`Usage: ${playUsage(p)}`);
  return p.body.replace(/\{\{\s*([\w-]+)\s*\}\}/g, (all, k) => (k in given ? String(given[k]).trim() : all));
}

export function findPlay(name: string, dir = PLAYS): Play {
  const p = playList(dir).find((x) => x.name === name);
  if (!p) throw new Error(`No play "${name}". Run xr play for the list.`);
  return p;
}
