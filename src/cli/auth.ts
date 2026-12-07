import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Where the CLI keeps its login (~/.xreacher/auth.json, readable by the user only) and its settings (config.json). */

export type Auth = { host: string; token: string; email: string };

export const configDir = () => process.env.XREACHER_DIR || join(homedir(), ".xreacher");
export const authPath = () => join(configDir(), "auth.json");
export const configPath = () => join(configDir(), "config.json");

function readJson(path: string): any {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

const trim = (url: string) => url.trim().replace(/\/+$/, "");

/** The Xreacher app the CLI signs in to: XREACHER_HOST, else config.json's host (`xr config host`), else xreacher.com. */
export const defaultHost = () => trim(process.env.XREACHER_HOST || readJson(configPath())?.host || "https://xreacher.com");

/** `xr config host <url>`: keeps the other settings in config.json. */
export function setHost(url: string): string {
  let host: string;
  try {
    const u = new URL(trim(url));
    if (!/^https?:$/.test(u.protocol) || u.username || u.password || trim(u.pathname) || u.search || u.hash) throw 0;
    host = u.origin;
  } catch {
    throw new Error("The host must be a link like https://xreacher.com (no path)");
  }
  saveConfig({ host });
  return host;
}

/** Sets keys in config.json and keeps the others. */
function saveConfig(set: Record<string, unknown>): void {
  mkdirSync(configDir(), { recursive: true, mode: 0o700 });
  const config = readJson(configPath());
  writeFileSync(configPath(), `${JSON.stringify({ ...(config && typeof config === "object" ? config : {}), ...set }, null, 2)}\n`);
}

/** `xr config ask on`: Pilot asks before a risky shell command. Off unless set: commands just run. */
export const askFirst = () => readJson(configPath())?.ask === true;
export const setAsk = (on: boolean) => saveConfig({ ask: on });

/** `xr config autoupdate off`: xr stays on the installed build. On unless set off. */
export const autoUpdate = () => readJson(configPath())?.autoupdate !== false;
export const setAutoUpdate = (on: boolean) => saveConfig({ autoupdate: on });

export function readAuth(): Auth | null {
  const auth = readJson(authPath());
  return auth?.token && auth?.host ? auth : null;
}

export function saveAuth(auth: Auth): void {
  mkdirSync(configDir(), { recursive: true, mode: 0o700 });
  chmodSync(configDir(), 0o700); // made earlier with the default mode (by Pi, or an older xr)
  writeFileSync(authPath(), `${JSON.stringify(auth, null, 2)}\n`, { mode: 0o600 });
  // An older file keeps its mode on write: set it again.
  chmodSync(authPath(), 0o600);
}

export function clearAuth(): void {
  rmSync(authPath(), { force: true });
}
