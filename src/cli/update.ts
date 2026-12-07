import { spawn } from "node:child_process";
import { existsSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { delimiter, join, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { autoUpdate, configDir } from "./auth.js";

/**
 * xr keeps itself current. At a start, once a day at most, the installer (the one on main,
 * fetched fresh, so its steps can change without touching an install) runs in the background
 * and looks whether main has moved past this build. If it has, it builds the new one next to
 * the installed one, in ~/.xreacher/builds/<commit>, and main.ts runs that from the next start.
 * The install on the PATH is never touched: an open session, a second terminal and a failed
 * update lose nothing. `xr config autoupdate off` stops it; `xr update` does the same look now.
 * It follows main also once npm holds a release: the release is what a new install starts on.
 */

/** What a build was made from: main's commit and that commit's date (dist/build.json, written by the installer). */
export type Build = { commit: string; date: string };

const INSTALL_URL = "https://raw.githubusercontent.com/xreacherhq/pilot/main/install.sh";
/** The installer from main, to pipe into sh. */
export const FETCH_INSTALLER = `if command -v curl >/dev/null 2>&1; then curl -fsSL --max-time 60 ${INSTALL_URL}; else wget -qO- --timeout=60 ${INSTALL_URL}; fi`;

const DAY = 24 * 60 * 60_000;
/** This build's dist folder. */
const DIST = fileURLToPath(new URL("..", import.meta.url));
/** A checkout of the repo (it has src/ next to dist/; an install does not) or a one-off `npx xreacher`: it runs itself and never updates. */
export const CHECKOUT = existsSync(join(DIST, "..", "src")) || DIST.split(sep).includes("_npx");

/** The build a dist folder holds, or null: an install from before builds were recorded, or a checkout. */
export function buildOf(dist: string): Build | null {
  try {
    const b = JSON.parse(readFileSync(join(dist, "build.json"), "utf8"));
    return typeof b?.commit === "string" && !Number.isNaN(Date.parse(b?.date)) ? { commit: b.commit, date: b.date } : null;
  } catch {
    return null;
  }
}

export const thisBuild = (): Build | null => buildOf(DIST);

/** The build the background update put next to the install, when it is newer than `mine` (or `mine` is not recorded). */
export function newerBuild(mine: Build | null, builds: string): { run: string; build: Build } | null {
  let commit = "";
  try {
    commit = readFileSync(join(builds, "current"), "utf8").trim();
  } catch {
    return null;
  }
  if (!/^[0-9a-f]{40}$/.test(commit)) return null;
  const dist = join(builds, commit, "node_modules", "xreacher", "dist");
  const build = buildOf(dist);
  const run = join(dist, "cli", "run.js");
  if (!build || !existsSync(run)) return null;
  if (mine && !(Date.parse(build.date) > Date.parse(mine.date))) return null;
  return { run, build };
}

/** What main.ts runs: the newer build's run.js when there is one, else `own`. */
export function entry(own: string): string {
  if (CHECKOUT) return own;
  try {
    const newer = newerBuild(thisBuild(), join(configDir(), "builds"));
    return newer ? pathToFileURL(newer.run).href : own;
  } catch {
    return own;
  }
}

/** The first start of a build the background update made: one line, once. */
export function updatedNote(dist = DIST): string | null {
  const marker = join(dist, "..", "..", "..", "new"); // builds/<commit>/new
  if (!existsSync(marker)) return null;
  rmSync(marker, { force: true });
  return "Updated to the latest Pilot.";
}

/**
 * Starts the background look for a newer main, once a day at most. Never waits and never
 * throws: no network, no curl, a full disk all end in the child, and tomorrow tries again.
 */
export function checkForUpdate(
  opts: { on?: boolean; dir?: string; build?: Build | null; checkout?: boolean; platform?: string; env?: NodeJS.ProcessEnv; now?: number; run?: typeof spawn } = {},
): boolean {
  try {
    const { on = autoUpdate(), dir = configDir(), build = thisBuild(), checkout = CHECKOUT, platform = process.platform, env = process.env, now = Date.now(), run = spawn } = opts;
    // Not in a checkout, not on Windows (the installer is a shell script), not in CI, and not from the update itself.
    if (!on || checkout || platform === "win32" || env.CI || env.XR_SIDE) return false;
    const stamp = join(dir, "update-check");
    try {
      if (now - statSync(stamp).mtimeMs < DAY) return false;
    } catch {
      // never looked yet
    }
    writeFileSync(stamp, "");
    run("sh", ["-c", `${FETCH_INSTALLER} | sh`], {
      detached: true,
      stdio: "ignore",
      env: { ...env, XR_SIDE: "1", XR_HAVE: build?.commit ?? "", XR_NO_START: "1", XREACHER_NO_ANIM: "1" },
    }).unref();
    return true;
  } catch {
    return false;
  }
}

/** `xr version`: the number, the build, and which file runs when more than one xr is on the PATH. */
export function versionText(version: string, build: Build | null, invoked = process.argv[1] ?? "", path = process.env.PATH ?? ""): string {
  const head = build
    ? `${version} · build ${build.commit.slice(0, 7)} of ${build.date.slice(0, 10)}`
    : `${version} · build not recorded (installed before builds were, or a checkout): xr update gets the latest`;
  // Each install once, in PATH order (two folders may link to the same one).
  const installs = new Map<string, string>();
  for (const dir of path.split(delimiter).filter(Boolean)) {
    try {
      const real = realpathSync(join(dir, "xr"));
      if (!installs.has(real)) installs.set(real, join(dir, "xr"));
    } catch {
      // no xr in this folder
    }
  }
  if (installs.size < 2) return head;
  let mine = "";
  try {
    mine = realpathSync(invoked);
  } catch {
    // started in a way that names no file
  }
  const rows = [...installs].map(([real, file]) => `  ${file}${real === mine ? "   (this one)" : ""}`);
  return `${head}\n${installs.size} xr installs are on your PATH. The first one runs when you type xr:\n${rows.join("\n")}`;
}
