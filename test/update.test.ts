import { mkdirSync, symlinkSync, utimesSync, writeFileSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { buildOf, checkForUpdate, newerBuild, updatedNote, versionText } from "../src/cli/update.js";
import { tmp } from "./tmp.js";

const A = "a".repeat(40);
const B = "b".repeat(40);
const mine = { commit: A, date: "2026-12-06T10:00:00.000Z" };

/** ~/.xreacher/builds with one build in it, as the background update leaves it. */
function builds(commit: string, date: string, opts: { run?: boolean; current?: string } = {}) {
  const dir = tmp("xr-builds-");
  const dist = join(dir, commit, "node_modules", "xreacher", "dist");
  mkdirSync(join(dist, "cli"), { recursive: true });
  writeFileSync(join(dist, "build.json"), JSON.stringify({ commit, date }));
  if (opts.run !== false) writeFileSync(join(dist, "cli", "run.js"), "");
  writeFileSync(join(dir, "current"), `${opts.current ?? commit}\n`);
  writeFileSync(join(dir, commit, "new"), "");
  return { dir, dist };
}

describe("the build xr runs", () => {
  it("is the one the background update made, when that is newer than the install", () => {
    const b = builds(B, "2026-12-07T09:00:00.000Z");
    expect(newerBuild(mine, b.dir)).toEqual({ run: join(b.dist, "cli", "run.js"), build: { commit: B, date: "2026-12-07T09:00:00.000Z" } });
    // An install from before builds were recorded is older than any build.
    expect(newerBuild(null, b.dir)?.build.commit).toBe(B);
  });

  it("is the install itself when that is as new or newer (a reinstall), or nothing usable is there", () => {
    expect(newerBuild(mine, builds(B, "2026-12-06T10:00:00.000Z").dir)).toBeNull();
    expect(newerBuild(mine, builds(B, "2026-12-01T00:00:00.000Z").dir)).toBeNull();
    expect(newerBuild(mine, tmp("xr-builds-none-"))).toBeNull();
    expect(newerBuild(mine, builds(B, "2026-12-07T09:00:00.000Z", { run: false }).dir)).toBeNull(); // cut short
    expect(newerBuild(mine, builds(B, "2026-12-07T09:00:00.000Z", { current: "../../etc" }).dir)).toBeNull();
    expect(newerBuild(mine, builds(B, "not a date").dir)).toBeNull();
    expect(buildOf(tmp("xr-dist-"))).toBeNull();
  });

  it("says it once, at the first start of the new build", () => {
    const b = builds(B, "2026-12-07T09:00:00.000Z");
    expect(updatedNote(b.dist)).toBe("Updated to the latest Pilot.");
    expect(updatedNote(b.dist)).toBeNull();
  });
});

describe("the daily look for a newer main", () => {
  const start = (over: Parameters<typeof checkForUpdate>[0] = {}) => {
    const dir = over.dir ?? tmp("xr-check-");
    const calls: any[] = [];
    const run = ((...a: any[]) => (calls.push(a), { unref() {} })) as any;
    const started = checkForUpdate({ on: true, dir, build: mine, checkout: false, platform: "linux", env: { PATH: "/usr/bin" }, run, ...over });
    return { started, calls, dir };
  };

  it("starts the installer in the background, told which build this is, and does not wait for it", () => {
    const { started, calls, dir } = start();
    expect(started).toBe(true);
    const [cmd, args, opts] = calls[0];
    expect([cmd, args[0]]).toEqual(["sh", "-c"]);
    expect(args[1]).toContain("https://raw.githubusercontent.com/xreacherhq/pilot/main/install.sh");
    expect(args[1]).toContain("--max-time 60");
    expect(opts).toMatchObject({ detached: true, stdio: "ignore" });
    expect(opts.env).toMatchObject({ XR_SIDE: "1", XR_HAVE: A, XR_NO_START: "1", PATH: "/usr/bin" });
    expect(existsSync(join(dir, "update-check"))).toBe(true);
    // An install from before builds were recorded: no commit to name, so any main is newer.
    expect(start({ build: null }).calls[0][2].env.XR_HAVE).toBe("");
  });

  it("looks once a day at most", () => {
    const first = start();
    expect(start({ dir: first.dir }).started).toBe(false);
    const yesterday = Date.now() / 1000 - 25 * 3600;
    utimesSync(join(first.dir, "update-check"), yesterday, yesterday);
    expect(start({ dir: first.dir }).started).toBe(true);
    expect(Date.now() - statSync(join(first.dir, "update-check")).mtimeMs).toBeLessThan(60_000);
  });

  it("not when turned off, in a checkout, on Windows, in CI or from the update itself; a failure is silent", () => {
    for (const over of [{ on: false }, { checkout: true }, { platform: "win32" }, { env: { CI: "true" } }, { env: { XR_SIDE: "1" } }]) {
      const r = start(over);
      expect([r.started, r.calls.length], JSON.stringify(over)).toEqual([false, 0]);
      expect(existsSync(join(r.dir, "update-check"))).toBe(false);
    }
    const broken = (() => {
      throw new Error("spawn sh ENOENT");
    }) as any;
    expect(start({ run: broken }).started).toBe(false);
    expect(start({ dir: join(tmp("xr-check-"), "no", "such", "folder") }).started).toBe(false);
  });
});

describe("xr version", () => {
  it("names the build, so an old install shows", () => {
    expect(versionText("0.1.0", { commit: A, date: "2026-12-06T10:00:00.000Z" }, "", "")).toBe("0.1.0 · build aaaaaaa of 2026-12-06");
    expect(versionText("0.1.0", null, "", "")).toContain("build not recorded");
  });

  it("says which file runs when more than one install is on the PATH", () => {
    const dir = tmp("xr-path-");
    const install = (name: string) => {
      mkdirSync(join(dir, name, "lib"), { recursive: true });
      mkdirSync(join(dir, name, "bin"));
      writeFileSync(join(dir, name, "lib", "main.js"), "");
      symlinkSync(join(dir, name, "lib", "main.js"), join(dir, name, "bin", "xr"));
      return join(dir, name, "bin");
    };
    const [old, now] = [install("old"), install("new")];
    // A second folder that links to the same install is not another install.
    mkdirSync(join(dir, "local"));
    symlinkSync(join(now, "xr"), join(dir, "local", "xr"));
    const path = [old, join(dir, "local"), now, join(dir, "empty")].join(":");
    expect(versionText("0.1.0", mine, join(dir, "local", "xr"), path)).toBe(
      `0.1.0 · build aaaaaaa of 2026-12-06\n2 xr installs are on your PATH. The first one runs when you type xr:\n  ${join(old, "xr")}\n  ${join(dir, "local", "xr")}   (this one)`,
    );
    expect(versionText("0.1.0", mine, join(now, "xr"), [join(dir, "local"), now].join(":"))).toBe("0.1.0 · build aaaaaaa of 2026-12-06");
  });
});
