import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

/**
 * The fence around the folder `xr` was started in. File tools may touch only
 * what is inside it (by realpath, so a symlink can't lead out), and never a
 * secret. Shell commands run in it; risky ones ask first.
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

  /** May a file tool use this path? */
  check(path: string | undefined): Verdict {
    const p = resolve(this.root, expand(path || "."));
    if (!this.inside(p)) return { ok: false, reason: `${path} is outside the folder Xreacher was started in.` };
    if (this.secret(p)) return { ok: false, reason: `${path} may hold secrets, so it is never read or written.` };
    return { ok: true, path: p };
  }

  /**
   * What to do with a shell command: run it, ask the user first, or refuse.
   * Refused: it names a secret file. Asked: it deletes recursively, uses sudo,
   * pipes a download into a shell, pushes with git, or names a path outside.
   */
  command(cmd: string): { run: true } | { run: false; ask: boolean; reason: string } {
    const words = cmd.split(/[\s;|&()<>`"']+/).filter(Boolean);
    if (words.some((w) => this.secret(w))) return { run: false, ask: false, reason: "The command names a file that may hold secrets." };
    const risky: [RegExp, string][] = [
      [/\brm\s+(-\w+\s+)*(-\w*[rR]\w*|--recursive)\b/, "deletes folders (rm -r)"],
      [/(^|[\s;|&(])sudo\b/, "runs as admin (sudo)"],
      [/\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(ba|z|k|da)?sh\b/, "runs a script from the internet"],
      [/\bgit\s+push\b/, "pushes with git"],
    ];
    for (const [re, what] of risky) if (re.test(cmd)) return { run: false, ask: true, reason: `This command ${what}.` };
    const outside = words.find(
      (w) => (isAbsolute(w) || w.startsWith("~") || w.split(/[\\/]/).includes("..")) && w !== "/dev/null" && !this.inside(w),
    );
    if (outside) return { run: false, ask: true, reason: `This command touches ${outside}, outside the folder.` };
    return { run: true };
  }
}

/** Names of environment variables a command never sees. */
const SECRET_ENV = /KEY|TOKEN|SECRET|PASSW|CREDENTIAL|AUTH|COOKIE|SESSION|PRIVATE|^AWS_|^GH_|^GITHUB_|^NPM_/i;

/** The environment for a shell command: the secrets taken out. */
export function scrubEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !SECRET_ENV.test(name)));
}
