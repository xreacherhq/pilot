import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { tmp } from "./tmp.js";

/**
 * install.sh as `curl ... | sh` runs it (the script on stdin, output to a pipe), with a
 * fake node and npm on PATH and a fresh HOME. The fake npm logs its calls, answers
 * `npm view xreacher version` with opts.latest, and an install puts a fake xr in the
 * prefix npm is configured with.
 */

const script = readFileSync(join(__dirname, "..", "install.sh"), "utf8");

type Opts = {
  latest?: string | null;
  node?: string;
  env?: Record<string, string>;
  fail?: string;
  input?: string;
  prefix?: string;
  slow?: boolean;
  cache?: string;
  configFails?: boolean;
  /** npm's global bin is not on the PATH (Node behind a symlink or a version manager's shims). */
  offPath?: boolean;
  /** The folder node and npm run from is not the user's to write (system Node). */
  locked?: boolean;
  /** GitHub's API answers with main's commit (the background update asks it first). */
  api?: boolean;
};

/** A fresh HOME and fake tools: node, curl (GitHub's tarball of main) and npm (logs its calls). */
function fakes(opts: Opts) {
  const root = tmp("xr-install-");
  const bin = join(root, "bin");
  const home = join(root, "home");
  for (const dir of [bin, home, join(root, "tmp")]) mkdirSync(dir);
  const tool = (name: string, body: string) => (writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`), chmodSync(join(bin, name), 0o755));
  tool("node", `[ "$1" = -v ] && echo v${opts.node ?? "24.11.1"}`);
  // GitHub's tarball of main: a folder with a package.json, made by git like GitHub's (its header names the commit).
  mkdirSync(join(root, "gh"));
  writeFileSync(join(root, "gh", "package.json"), "{}");
  const git = (...args: string[]) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...args], { cwd: join(root, "gh"), encoding: "utf8" });
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "main");
  const sha = git("rev-parse", "HEAD").stdout.trim();
  spawnSync("sh", ["-c", `git archive --prefix=pilot-main/ HEAD | gzip > "${root}/main.tgz"`], { cwd: join(root, "gh") });
  tool("curl", `echo "curl $*" >> "${root}/calls"; case "$*" in *api.github.com*) ${opts.api ? `printf %s ${sha}` : "exit 22"} ;; *) cat "${root}/main.tgz" ;; esac`);
  const view = opts.latest === null ? "exit 1" : `echo '${opts.latest ?? "0.0.1"}'`;
  // The global folder is writable unless the test says otherwise. `npm config set prefix`
  // changes what the next call reports (configFails is a read-only home).
  const global = opts.prefix ?? join(root, "npm-global");
  const prefixFile = join(root, "prefix");
  tool("npm", [
    `echo "npm $* (in $(basename "$PWD"))" >> "${root}/calls"`,
    `mkdir -p "${global}"`,
    `case "$1 $2" in`,
    `  "config get") echo "${opts.cache ?? join(root, "npm-cache")}" ;;`,
    `  "config set") ${opts.configFails ? "exit 1" : `echo "$4" > "${prefixFile}"; exit 0`} ;;`,
    `  "prefix -g") cat "${prefixFile}" 2>/dev/null || echo "${global}" ;;`,
    `esac`,
    `case $1 in`,
    `  -v) echo 11.6.2 ;;`,
    `  view) ${view} ;;`,
    `  pack) echo xreacher-0.1.0.tgz ;;`,
    `  install) ${opts.slow ? `sleep 3 & wait $!; touch "${root}/finished"` : ""}`,
    // The background update: a build of its own, next to the install.
    `    if [ "$2" = --prefix ]; then d="$3/node_modules/xreacher/dist"; mkdir -p "$d/cli"; echo "// run" > "$d/cli/run.js"; printf '{"commit":"${sha}","date":"2026-12-07T00:00:00.000Z"}' > "$d/build.json"; exit 0; fi`,
    `    [ "$2" = -g ] || exit 0`,
    `    dest_prefix="\${npm_config_prefix:-$(cat "${prefixFile}" 2>/dev/null)}"`,
    `    if [ -n "$dest_prefix" ]; then dest="$dest_prefix/bin"; mkdir -p "$dest"; else dest="${opts.offPath ? join(global, "bin") : bin}"; mkdir -p "$dest"; fi`,
    // xr answers --version; anything else is a start, logged with whether it has the terminal.
    `    ${opts.fail ? `echo "${opts.fail}"; exit 243` : `for c in xr xreacher; do rm -f "$dest/$c"; printf '#!/bin/sh\\n# xreacher\\n[ "$1" = --version ] && echo 0.1.0 && exit\\n[ -t 0 ] && t=terminal || t=pipe\\necho "'$c' $* ($t)" >> "${root}/started"\\n' > "$dest/$c"; chmod +x "$dest/$c"; done`} ;;`,
    `esac`,
  ].join("\n") + "\n");
  if (opts.locked ?? opts.prefix !== undefined) chmodSync(bin, 0o555);
  const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: home, SHELL: "/bin/zsh", TMPDIR: join(root, "tmp"), TERM: "xterm-256color", ...opts.env };
  const calls = () =>
    existsSync(join(root, "calls"))
      ? readFileSync(join(root, "calls"), "utf8").trim().split("\n").map((c) => c.replace(/ \(in [^)]*\)$/, (m) => (m.includes("pilot-main") ? " (in the download)" : "")))
      : [];
  const started = () => (existsSync(join(root, "started")) ? readFileSync(join(root, "started"), "utf8").trim().split("\n") : []);
  return { root, bin, home, env, calls, started, global, sha };
}

/** install.sh as `curl ... | sh` runs it: the script on stdin, output to a pipe. */
function run(opts: Opts = {}, f = fakes(opts)) {
  const out = spawnSync("sh", [], { input: opts.input ?? script, encoding: "utf8", env: f.env });
  return { ...out, f, calls: f.calls(), home: f.home, config: existsSync(join(f.home, ".xreacher")), tmpLeft: readdirSync(join(f.root, "tmp")) };
}

/** The same in a real terminal (a pty from util-linux's script); the script still comes down a pipe. */
function runInTerminal(opts: Opts = {}, f = fakes(opts)) {
  writeFileSync(join(f.root, "install.sh"), script);
  // script runs its command with $SHELL, and the user's shell here (zsh, for the rc file the installer
  // picks) need not be installed where the tests run: script gets sh, the installer still sees theirs.
  const out = spawnSync("script", ["-qec", `export SHELL="${f.env.SHELL}"; cat "${join(f.root, "install.sh")}" | sh`, "/dev/null"], {
    encoding: "utf8",
    env: { XREACHER_NO_ANIM: "1", ...f.env, SHELL: "/bin/sh" },
    input: "",
  });
  return { ...out, f, started: f.started(), tmpLeft: readdirSync(join(f.root, "tmp")) };
}

/** What the user's shell finds for a command right after the installer, with the PATH it had. */
const found = (f: ReturnType<typeof fakes>, cmd: string) => spawnSync("sh", ["-c", `command -v ${cmd} >/dev/null && ${cmd} --version`], { encoding: "utf8", env: f.env }).stdout.trim();

const VIEW = "npm view xreacher version --fetch-retries=0 --fetch-timeout=8000";
/** The install itself, among npm's calls. */
const installed = (calls: string[]) => calls.filter((c) => c.startsWith("npm install -g")).at(-1);

describe("install.sh", () => {
  it("builds main from GitHub while npm holds the placeholder, and leaves no temp files", () => {
    const r = run();
    expect(r.status).toBe(0);
    expect(r.calls).toEqual([
      "npm -v",
      "npm prefix -g",
      "npm config get cache",
      VIEW,
      "curl -fsSL https://codeload.github.com/xreacherhq/pilot/tar.gz/main",
      // built in the download, then installed from the packed result
      "npm install --include=dev --no-audit --no-fund (in the download)",
      "npm pack --ignore-scripts --silent (in the download)",
      "npm install -g ./xreacher-0.1.0.tgz (in the download)",
      // where npm put xr: is the xr on the PATH this install?
      "npm prefix -g",
    ]);
    expect(r.stdout).toContain("Installed xreacher 0.1.0");
    expect(r.stdout).toContain("Xreacher Pilot 0.1.0 is installed.");
    expect(r.config).toBe(false); // no sign-in host is written
    expect(r.tmpLeft).toEqual([]);
  });

  it("installs the npm release once there is one, never the placeholder", () => {
    expect(installed(run({ latest: "0.2.0" }).calls)).toBe("npm install -g xreacher@>0.0.1");
    // json=true in .npmrc quotes the version; a registry that can't be asked: the GitHub build.
    for (const latest of ['"0.0.1"', "", null]) expect(installed(run({ latest }).calls), String(latest)).toBe("npm install -g ./xreacher-0.1.0.tgz (in the download)");
  });

  it("XR_CHANNEL picks the channel", () => {
    expect(installed(run({ latest: "0.2.0", env: { XR_CHANNEL: "dev" } }).calls)).toBe("npm install -g ./xreacher-0.1.0.tgz (in the download)");
    expect(run({ env: { XR_CHANNEL: "npm" } }).calls).toEqual(["npm -v", "npm prefix -g", "npm config get cache", "npm install -g xreacher@>0.0.1", "npm prefix -g"]);
  });

  it("stops before installing on an old Node", () => {
    const r = run({ node: "20.11.0" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("You have Node 20.11.0. Xreacher Pilot needs Node 22.19 or newer");
    expect(r.calls).toEqual([]);
  });

  it("installs into a folder of the user's own when npm's global folder needs sudo", () => {
    const r = run({ prefix: "/" });
    expect(r.status).toBe(0);
    expect(r.calls.slice(0, 2)).toEqual(["npm -v", "npm prefix -g"]);
    expect(r.calls[2]).toBe(`npm config set prefix ${join(r.home, ".local")}`);
    expect(r.calls.at(-1)).toBe("npm install -g ./xreacher-0.1.0.tgz (in the download)");
    // The next terminal finds xr (and a later `npm i -g` uses the same folder).
    expect(r.stdout).toContain("~/.local/bin is on your PATH for new terminals (.zshrc)");
    expect(r.tmpLeft).toEqual([]);
  });

  it("links xr and xreacher into a folder on the PATH when npm's own is not on it", () => {
    // Node behind a version manager's shims: the folder npm runs from is the user's.
    const shims = run({ offPath: true });
    expect(shims.stdout).toContain(`xr and xreacher are on your PATH (linked in ${shims.f.bin})`);
    expect(shims.stdout).toContain("Run: xr   in the folder Pilot should work in.");
    expect([found(shims.f, "xr"), found(shims.f, "xreacher")]).toEqual(["0.1.0", "0.1.0"]);
    // System Node: ~/.local/bin is on the PATH (made if it is not there yet), nothing goes into a profile.
    const f = fakes({ offPath: true, locked: true });
    f.env.PATH = `${f.env.PATH}:${join(f.home, ".local", "bin")}`;
    const local = run({}, f);
    expect(local.stdout).toContain("xr and xreacher are on your PATH (linked in ~/.local/bin)");
    expect([found(f, "xr"), found(f, "xreacher")]).toEqual(["0.1.0", "0.1.0"]);
    expect(existsSync(join(f.home, ".zshrc"))).toBe(false);
    // An update: the second run finds both where the first put them.
    const again = run({}, f);
    expect(again.stdout).toContain("xr and xreacher are on your PATH");
    expect(again.stdout).not.toContain("linked in");
    expect([found(f, "xr"), found(f, "xreacher")]).toEqual(["0.1.0", "0.1.0"]);
  });

  it("leaves another tool's xr alone and repairs a link of its own", () => {
    const f = fakes({ offPath: true, locked: true });
    const local = join(f.home, ".local", "bin");
    const mine = join(f.home, "bin");
    f.env.PATH = `${f.env.PATH}:${local}:${mine}`;
    mkdirSync(local, { recursive: true });
    mkdirSync(mine);
    writeFileSync(join(local, "xr"), "#!/bin/sh\necho another tool\n", { mode: 0o755 });
    symlinkSync(join(f.root, "gone", "xr"), join(mine, "xr")); // an old install's link, now pointing nowhere
    const r = run({}, f);
    expect(readFileSync(join(local, "xr"), "utf8")).toContain("another tool");
    expect(readlinkSync(join(mine, "xr"))).toBe(join(f.global, "bin", "xr"));
    // The other xr still comes first: say so, and give the line that puts ours in front.
    expect(r.stdout).toContain(`Another xr comes first on your PATH: ${join(local, "xr")}`);
    expect(r.stdout).toContain(`Run: export PATH="${join(f.global, "bin")}:$PATH" && xr`);
  });

  it("with no folder to link into, writes the PATH line and gives the one for this terminal", () => {
    const r = run({ offPath: true, locked: true });
    const dir = join(r.f.global, "bin");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("Installed xreacher 0.1.0");
    expect(r.stdout).toContain(`${dir} is on your PATH for new terminals (.zshrc)`);
    expect(r.stdout).toContain(`Run: export PATH="${dir}:$PATH" && xr`);
    expect(r.stdout).not.toContain("Open a new terminal");
    expect(readFileSync(join(r.home, ".zshrc"), "utf8")).toContain(`export PATH="${dir}:$PATH"`);
    // The same line once, however often the installer runs.
    run({}, r.f);
    expect(readFileSync(join(r.home, ".zshrc"), "utf8").split("export PATH=").length).toBe(2);
    // fish has its own way to say it.
    const fish = fakes({ prefix: "/", env: { SHELL: "/usr/bin/fish" } });
    mkdirSync(join(fish.home, ".config", "fish"), { recursive: true });
    expect(run({}, fish).stdout).toContain('Run: fish_add_path "$HOME/.local/bin"; xr');
  });

  it.runIf(process.platform === "linux")("starts Pilot by itself in a real terminal, on the terminal and not the pipe", () => {
    const r = runInTerminal();
    expect(r.stdout).toContain("Starting Pilot. Next time, run");
    expect(r.started).toEqual(["xr  (terminal)"]);
    expect(r.tmpLeft).toEqual([]);
    // Not on the PATH of this terminal: it still starts, and says how to start it again here.
    const off = runInTerminal({ offPath: true, locked: true });
    expect(off.started).toEqual(["xr  (terminal)"]);
    expect(off.stdout).toContain("To start Pilot again in this terminal:");
    expect(off.stdout).toContain(`export PATH="${join(off.f.global, "bin")}:$PATH" && xr`);
    // Asked not to, or in CI: as without a terminal.
    for (const env of [{ XR_NO_START: "1" }, { CI: "true" }]) {
      const quiet = runInTerminal({ env });
      expect(quiet.started, JSON.stringify(env)).toEqual([]);
      expect(quiet.stdout).toContain("Run");
      expect(quiet.stdout).not.toContain("Starting Pilot");
    }
  });

  it("does not start Pilot without a terminal", () => {
    const r = run();
    expect(r.f.started()).toEqual([]);
    expect(r.stdout).toContain("Run: xr   in the folder Pilot should work in.");
  });

  it("an older xr in front on the PATH is made to run this install, or named", () => {
    // An earlier global npm folder comes first on the PATH; the new install lands elsewhere.
    const older = (link: boolean) => {
      const f = fakes({ offPath: true, locked: true });
      const dir = join(f.home, "old-npm", "bin");
      mkdirSync(join(f.home, "old-npm", "lib"), { recursive: true });
      mkdirSync(dir);
      const file = link ? join(f.home, "old-npm", "lib", "xr.js") : join(dir, "xr");
      writeFileSync(file, "#!/bin/sh\n# xreacher\necho 0.0.9\n", { mode: 0o755 });
      if (link) symlinkSync(file, join(dir, "xr"));
      f.env.PATH = `${dir}:${f.env.PATH}`;
      return { f, dir, r: run({}, f) };
    };
    const linked = older(true);
    expect(found(linked.f, "xr")).toBe("0.1.0");
    expect(readlinkSync(join(linked.dir, "xr"))).toBe(join(linked.f.global, "bin", "xr"));
    expect(linked.r.stdout).toContain("An older xr was first on your PATH: ~/old-npm/bin/xr runs this install now");
    expect(linked.r.stdout).toContain("Installed xreacher 0.1.0");
    // A file that is not a link is not ours to replace: it is named, with the line that puts this install in front.
    const file = older(false);
    expect(file.r.stdout).toContain(`An older xr comes first on your PATH: ${join(file.dir, "xr")}`);
    expect(file.r.stdout).toContain(`Run: export PATH="${join(file.f.global, "bin")}:$PATH" && xr`);
    expect(file.r.stdout).toContain("Installed xreacher 0.1.0");
  });

  it("writes nothing when npm's global folder is writable", () => {
    const r = run();
    expect(r.calls.slice(0, 2)).toEqual(["npm -v", "npm prefix -g"]);
    expect(r.calls).not.toContain("npm config set prefix ~/.local");
    expect(r.stdout).not.toContain("~/.local/bin");
  });

  it("still installs for this run when npm's config is read-only", () => {
    const r = run({ prefix: "/", configFails: true });
    expect(r.status).toBe(0);
    expect(r.calls).toContain(`npm config set prefix ${join(r.home, ".local")}`);
    expect(r.stdout).toContain("npm could not save the new folder");
    expect(r.stdout).toContain("~/.local/bin is on your PATH for new terminals (.zshrc)");
  });

  it("uses a temporary cache when npm's cache belongs to another user", () => {
    // A file owned by root in the cache: nothing here runs as root, so fake it with /etc.
    const r = run({ cache: "/etc" });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("npm's cache has files owned by root: this install used a temporary cache");
    expect(r.tmpLeft).toEqual([]);
  });

  it("shows npm's error and the way out when the install fails", () => {
    const r = run({ fail: "npm error code EACCES" });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("- Installing xreacher from GitHub with npm failed");
    expect(r.stderr).toContain("npm error code EACCES");
    expect(r.stderr).toContain("sudo chown -R");
    expect(run({ fail: "npm error code E404" }).stderr).not.toContain("permissions");
    expect(r.tmpLeft).toEqual([]);
  });

  it("prints no escape codes into a pipe, even with a colour terminal set", () => {
    const r = run({ env: { COLORTERM: "truecolor" } });
    expect(r.stdout + r.stderr).not.toContain("\x1b");
    expect(r.stderr).toBe(""); // no "cannot open /dev/tty" without a terminal
  });

  it("keeps the sky moving after the intro while the install runs", () => {
    // One frame at t seconds (XR_ART_AT), as it plays while an install still runs (XR_ART_AMB).
    const at = (t: number, amb = true) =>
      spawnSync("sh", [join(__dirname, "..", "install.sh")], {
        encoding: "utf8",
        env: { PATH: "/usr/bin:/bin", LINES: "36", COLUMNS: "120", COLORTERM: "truecolor", XR_ART_AT: String(t), ...(amb ? { XR_ART_AMB: "1" } : {}) },
      });
    const still = at(99, false);
    expect(still.stderr).toBe("");
    const later = [3.1, 4.7, 6.3, 9.2, 12.4].map((t) => at(t));
    for (const f of later) {
      expect(f.stderr).toBe(""); // no awk errors
      expect(f.stdout).toContain("P I L O T");
    }
    // Every frame differs from the still sky and from the others: messages are moving.
    const frames = [still.stdout, ...later.map((f) => f.stdout)];
    expect(new Set(frames).size).toBe(frames.length);
  });

  it("runs nothing when the download is cut short", () => {
    for (const cut of [0.3, 0.6, 0.9, 0.99]) {
      const r = run({ input: script.slice(0, Math.floor(script.length * cut)) });
      expect(r.calls, `cut at ${cut}`).toEqual([]);
    }
  });

  it("stops npm and clears up on Ctrl-C mid-build", async () => {
    const f = fakes({ slow: true });
    const sh = spawn("sh", [], { env: f.env, stdio: ["pipe", "pipe", "pipe"] });
    sh.stdin.end(script);
    await new Promise((r) => setTimeout(r, 1200)); // npm is building
    expect(f.calls().at(-1)).toBe("npm install --include=dev --no-audit --no-fund (in the download)");
    sh.kill("SIGINT");
    const code = await new Promise((r) => sh.on("exit", (c) => r(c)));
    expect(code).toBe(130);
    expect(readdirSync(join(f.root, "tmp"))).toEqual([]); // the download and the log are gone
    await new Promise((r) => setTimeout(r, 2500));
    expect(existsSync(join(f.root, "finished"))).toBe(false); // npm was stopped, not left running
  });
});

describe("install.sh as xr's background update (XR_SIDE)", () => {
  const OLD = "0".repeat(40);
  const side = (f: ReturnType<typeof fakes>, have: string) => spawnSync("sh", [], { input: script, encoding: "utf8", env: { ...f.env, XR_SIDE: "1", XR_HAVE: have } });
  const builds = (f: ReturnType<typeof fakes>) => join(f.home, ".xreacher", "builds");

  it("builds a newer main next to the install, and leaves the install and npm's settings alone", () => {
    // A system Node too: the build needs no global folder.
    for (const opts of [{ api: true }, { api: true, prefix: "/" }]) {
      const f = fakes(opts);
      expect(side(f, OLD).status).toBe(0);
      expect(readFileSync(join(builds(f), "current"), "utf8").trim()).toBe(f.sha);
      expect(existsSync(join(builds(f), f.sha, "node_modules", "xreacher", "dist", "cli", "run.js"))).toBe(true);
      expect(existsSync(join(builds(f), f.sha, "new"))).toBe(true); // xr says "Updated" once, at its next start
      expect(readdirSync(builds(f)).sort()).toEqual([f.sha, "current"].sort()); // nothing half-made is left
      const calls = f.calls();
      expect(calls.filter((c) => /^npm (install -g|config set)/.test(c))).toEqual([]);
      expect(calls).toContain(`npm install --prefix ${join(builds(f), ".new")} --no-audit --no-fund ./xreacher-0.1.0.tgz (in the download)`);
      expect(readdirSync(join(f.root, "tmp"))).toEqual([]);
      expect(f.started()).toEqual([]);
    }
  });

  it("does nothing when the install is main already: one small question to GitHub", () => {
    const f = fakes({ api: true });
    expect(side(f, f.sha).status).toBe(0);
    expect(existsSync(builds(f))).toBe(false);
    expect(f.calls().filter((c) => c.startsWith("curl"))).toEqual([expect.stringContaining("api.github.com/repos/xreacherhq/pilot/commits/main")]);
  });

  it("reads main's commit from the archive when GitHub's API can't be asked", () => {
    const f = fakes({ api: false });
    side(f, OLD);
    expect(readFileSync(join(builds(f), "current"), "utf8").trim()).toBe(f.sha);
    // The same build as the install: downloaded, seen to be the same, nothing made.
    const same = fakes({ api: false });
    side(same, same.sha);
    expect(existsSync(join(builds(same), "current"))).toBe(false);
    expect(readdirSync(builds(same))).toEqual([]);
  });

  it("keeps the build before the new one (a session may still run it) and drops the ones before that", () => {
    const f = fakes({ api: true });
    const [a, b] = ["a".repeat(40), "b".repeat(40)];
    for (const old of [a, b]) mkdirSync(join(builds(f), old), { recursive: true });
    writeFileSync(join(builds(f), "current"), `${b}\n`);
    side(f, b);
    expect(readdirSync(builds(f)).sort()).toEqual([f.sha, b, "current"].sort());
  });

  it("two at once: the second leaves it to the first", () => {
    const f = fakes({ api: true });
    mkdirSync(join(builds(f), ".busy"), { recursive: true });
    side(f, OLD);
    expect(readdirSync(builds(f))).toEqual([".busy"]);
  });
});
