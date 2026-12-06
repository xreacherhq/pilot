import { existsSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The fence around the folder `xr` was started in. File tools may touch only
 * what is inside it (by realpath, so a symlink can't lead out), and never a
 * secret. Shell commands run in it, without asking; with `xr config ask on`
 * the risky ones ask first.
 *
 * Best effort, not an OS sandbox: a shell command can still do anything the
 * user can. See README, "Local bridge".
 */

export type Verdict = { ok: true; path: string } | { ok: false; reason: string };

/** Files and folders that are never read or written. */
const SECRET_NAMES = [
  /^\.env(\..*)?$/i,
  /\.pem$/i,
  /^id_/,
  /^\.ssh$/,
  /^\.aws$/,
  /^\.npmrc$/,
  /^\.git-credentials$/,
  /\.keychain(-db)?$/i,
  /^keychains$/i,
  /^\.xreacher$/,
];

export const isSecret = (path: string): boolean =>
  path.split(/[\\/]+/).some((part) => SECRET_NAMES.some((re) => re.test(part)));

const expand = (p: string) => (p === "~" || p.startsWith("~/") ? join(homedir(), p.slice(1)) : p);

/** A tool's path as Pi's file tools read it (utils/paths.js normalizePath): unicode spaces, a leading @, ~ and file:// URLs. */
const piPath = (p: string): string => {
  const n = expand(p.replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, " ").replace(/^@/, ""));
  try {
    return /^file:\/\//.test(n) ? fileURLToPath(n) : n;
  } catch {
    return n;
  }
};

/** The file Pi's read opens when the path itself doesn't exist (path-utils.js resolveReadPath): a macOS variant of the name. */
function readVariant(p: string): string {
  if (existsSync(p)) return p;
  const nfd = p.normalize("NFD");
  const curly = (s: string) => s.replace(/'/g, "\u2019");
  return [p.replace(/ (AM|PM)\./gi, "\u202F$1."), nfd, curly(p), curly(nfd)].find((v) => v !== p && existsSync(v)) ?? p;
}

/** A shell glob's last part as a regex (a leading * or ? doesn't match a dot file, as in bash). */
const globRe = (g: string) =>
  new RegExp(
    `^${g.startsWith(".") ? "" : "(?!\\.)"}${g.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`,
  );

/** realpath, also for a path that doesn't exist yet: its nearest existing parent's. */
function real(path: string): string {
  let at = path;
  const rest: string[] = [];
  while (!existsSync(at)) {
    const up = dirname(at);
    if (up === at) break;
    rest.unshift(basename(at));
    at = up;
  }
  return join(realpathSync(at), ...rest);
}

export class Fence {
  readonly root: string;

  constructor(folder: string) {
    this.root = realpathSync(folder);
  }

  /** Inside the fence (the folder itself counts). */
  inside(path: string): boolean {
    const p = real(resolve(this.root, expand(path)));
    return p === this.root || p.startsWith(this.root.endsWith(sep) ? this.root : this.root + sep);
  }

  /** Names a secret inside the fence (the folder's own path doesn't count). Also by its real path: a harmless name can link to a secret. */
  private secret(path: string): boolean {
    const p = resolve(this.root, expand(path));
    if (!this.inside(p)) return isSecret(path);
    return isSecret(relative(this.root, p)) || isSecret(relative(this.root, real(p)));
  }

  /** May a file tool use this path? The verdict's path is the one to use (what Pi would open). */
  check(path: string | undefined, read = false): Verdict {
    const p0 = resolve(this.root, piPath(path || "."));
    const p = read ? readVariant(p0) : p0;
    if (!this.inside(p)) return { ok: false, reason: `${path} is outside the folder Xreacher was started in.` };
    if (this.secret(p)) return { ok: false, reason: `${path} may hold secrets, so it is never read or written.` };
    return { ok: true, path: p };
  }

  /**
   * What to do with a shell command: run it, ask the user first, or refuse.
   * Refused: it names a secret file (also through quotes, escapes or a glob).
   * Asked (only when the user turned asking on, else it runs): it deletes recursively, uses sudo, runs a downloaded script, pushes
   * with git, uploads or connects out, names a path outside, hides names
   * behind $ or backticks ($? and the like are fine), or reads whole folders
   * (grep -r, find -exec, xargs, tar, inline code) where a secret lies.
   */
  command(cmd: string): { run: true } | { run: false; ask: boolean; reason: string } {
    const words = cmd.replace(/['"\\]/g, "").split(/[\s;|&()<>`=,{}]+/).map((w) => w.replace(/^@/, "")).filter(Boolean);
    if (words.some((w) => this.secret(w) || this.globHitsSecret(w)))
      return { run: false, ask: false, reason: "The command names a file that may hold secrets." };
    const risky: [RegExp, string][] = [
      [/(?<!\$)\$(?![?#$!-])|`|\{[^}]*,/, "uses $, backticks or {a,b}, so the files it touches can't be checked first"],
      [/\brm\s+(-\w+\s+)*(-\w*[rR]\w*|--recursive)\b/, "deletes folders (rm -r)"],
      [/(^|[\s;|&(])sudo\b/, "runs as admin (sudo)"],
      [/\b(curl|wget)\b[\s\S]*(^|[\s;|&])(sudo\s+)?(ba|z|k|da)?sh\b/, "runs a script from the internet"],
      [/\bgit\s+push\b/, "pushes with git"],
      [/\bcurl\b.*\s(-[a-zA-Z]*[dFT]|--data\S*|--form\S*|--upload-file|-X\s*(POST|PUT|PATCH))\b|\bwget\b.*--(post|body)-/, "uploads data"],
      [/(^|[\s;|&(])(nc|ncat|netcat|socat|scp|sftp|rsync|ssh|ftp|telnet)\b/, "connects to another computer"],
    ];
    for (const [re, what] of risky) if (re.test(cmd)) return { run: false, ask: true, reason: `This command ${what}.` };
    if (WALKS.test(cmd) && this.holdsSecret())
      return { run: false, ask: true, reason: "This command reads whole folders, and this folder has files that may hold secrets (.env, keys)." };
    const outside = words.find(
      (w) => (isAbsolute(w) || w.startsWith("~") || w.split(/[\\/]/).includes("..")) && w !== "/dev/null" && !this.inside(w),
    );
    if (outside) return { run: false, ask: true, reason: `This command touches ${outside}, outside the folder.` };
    return { run: true };
  }

  /** A secret file somewhere in the folder (a bounded look: past the bound, assume one). */
  private holdsSecret(): boolean {
    const todo: [string, number][] = [[this.root, 0]];
    let seen = 0;
    for (let next; (next = todo.pop()); ) {
      const [at, depth] = next;
      let names: { name: string; isDirectory(): boolean }[];
      try {
        names = readdirSync(at, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const d of names) {
        if (++seen > 5000) return true;
        if (isSecret(d.name)) return true;
        if (d.isDirectory() && depth < 8 && d.name !== "node_modules" && d.name !== ".git") todo.push([join(at, d.name), depth + 1]);
      }
    }
    return false;
  }

  /** A glob word (`.en?`, `*.pem`) that matches a secret in its folder; a glob in the folder part counts as one. */
  private globHitsSecret(word: string): boolean {
    if (!/[*?[]/.test(word)) return false;
    const dir = dirname(word);
    if (/[*?[]/.test(dir)) return true;
    let names: string[];
    try {
      names = readdirSync(resolve(this.root, expand(dir)));
    } catch {
      return false;
    }
    let re: RegExp;
    try {
      re = globRe(basename(word));
    } catch {
      return true;
    }
    return names.some((n) => re.test(n) && this.secret(join(dir, n)));
  }
}

/** Commands that read every file under a folder, dot files too, without naming them. */
const WALKS = new RegExp(
  [
    String.raw`\b(e|f)?grep\b[^;|&]*\s(-\w*[rR]\w*|--recursive|--dereference-recursive)\b`,
    String.raw`\b(rg|ag)\b[^;|&]*\s(-\w*u|--hidden|--no-ignore|-\w*\.)`,
    String.raw`\bfind\b[^;|&]*\s-(exec|execdir|ok|okdir)\b`,
    String.raw`\bxargs\b`,
    String.raw`\b(tar|zip|7z|cpio)\b`,
    String.raw`\b(python3?|node|perl|ruby|php|deno|bun)\b[^;|&]*\s-(c|e|p|-eval)\b`,
  ].join("|"),
);

/** Names of environment variables a command never sees. */
const SECRET_ENV = /KEY|TOKEN|SECRET|PASSW|CREDENTIAL|AUTH|COOKIE|SESSION|PRIVATE|^AWS_|^GH_|^GITHUB_|^NPM_/i;

/** The environment for a shell command: the secrets taken out. */
export function scrubEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !SECRET_ENV.test(name)));
}
