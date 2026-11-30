import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Where the CLI keeps its login: ~/.xreacher/auth.json, readable by the user only. */

export type Auth = { host: string; token: string; email: string };

export const configDir = () => process.env.XREACHER_DIR || join(homedir(), ".xreacher");
export const authPath = () => join(configDir(), "auth.json");
/** The Xreacher app the CLI talks to. XREACHER_HOST for another (a dev server). */
export const defaultHost = () => (process.env.XREACHER_HOST || "https://xreacher.com").replace(/\/+$/, "");

export function readAuth(): Auth | null {
  try {
    const auth = JSON.parse(readFileSync(authPath(), "utf8"));
    return auth?.token && auth?.host ? auth : null;
  } catch {
    return null;
  }
}

export function saveAuth(auth: Auth): void {
  mkdirSync(configDir(), { recursive: true, mode: 0o700 });
  writeFileSync(authPath(), `${JSON.stringify(auth, null, 2)}\n`, { mode: 0o600 });
  // An older file keeps its mode on write: set it again.
  chmodSync(authPath(), 0o600);
}

export function clearAuth(): void {
  rmSync(authPath(), { force: true });
}
