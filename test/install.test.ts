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
};

/** A fresh HOME and fake tools: node, curl (GitHub's tarball of main) and npm (logs its calls). */
function fakes(opts: Opts) {
  const root = tmp("xr-install-");
  const bin = join(root, "bin");
  const home = join(root, "home");
  for (const dir of [bin, home, join(root, "tmp")]) mkdirSync(dir);
  const tool = (name: string, body: string) => (writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`), chmodSync(join(bin, name), 0o755));
  tool("node", `[ "$1" = -v ] && echo v${opts.node ?? "24.11.1"}`);
  // GitHub's tarball of main: a folder with a package.json.
  mkdirSync(join(root, "gh", "pilot-main"), { recursive: true });
  writeFileSync(join(root, "gh", "pilot-main", "package.json"), "{}");
  spawnSync("tar", ["-czf", join(root, "main.tgz"), "-C", join(root, "gh"), "pilot-main"]);
  tool("curl", `echo "curl $*" >> "${root}/calls"; cat "${root}/main.tgz"`);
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
  return { root, bin, home, env, calls, started, global };
}

/** install.sh as `curl ... | sh` runs it: the script on stdin, output to a pipe. */
function run(opts: Opts = {}, f = fakes(opts)) {
  const out = spawnSync("sh", [], { input: opts.input ?? script, encoding: "utf8", env: f.env });
  return { ...out, f, calls: f.calls(), home: f.home, config: existsSync(join(f.home, ".xreacher")), tmpLeft: readdirSync(join(f.root, "tmp")) };
}

/** The same in a real terminal (a pty from util-linux's script); the script still comes down a pipe. */
function runInTerminal(opts: Opts = {}, f = fakes(opts)) {
  writeFileSync(join(f.root, "install.sh"), script);
  const out = spawnSync("script", ["-qec", `cat "${join(f.root, "install.sh")}" | sh`, "/dev/null"], { encoding: "utf8", env: { XREACHER_NO_ANIM: "1", ...f.env }, input: "" });
  return { ...out, f, started: f.started(), tmpLeft: readdirSync(join(f.root, "tmp")) };
}

/** What the user's shell finds for a command right after the installer, with the PATH it had. */
const found = (f: ReturnType<typeof fakes>, cmd: string) => spawnSync("sh", ["-c", `command -v ${cmd} >/dev/null && ${cmd} --version`], { encoding: "utf8", env: f.env }).stdout.trim();

const VIEW = "npm view xreacher version --fetch-retries=0 --fetch-timeout=8000";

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
    ]);
    expect(r.stdout).toContain("Installed xreacher 0.1.0");
    expect(r.stdout).toContain("Xreacher Pilot 0.1.0 is installed.");
    expect(r.config).toBe(false); // no sign-in host is written
    expect(r.tmpLeft).toEqual([]);
  });

  it("installs the npm release once there is one, never the placeholder", () => {
    expect(run({ latest: "0.2.0" }).calls.at(-1)).toBe("npm install -g xreacher@>0.0.1");
    // json=true in .npmrc quotes the version; a registry that can't be asked: the GitHub build.
    for (const latest of ['"0.0.1"', "", null]) expect(run({ latest }).calls.at(-1), String(latest)).toBe("npm install -g ./xreacher-0.1.0.tgz (in the download)");
  });

  it("XR_CHANNEL picks the channel", () => {
    expect(run({ latest: "0.2.0", env: { XR_CHANNEL: "dev" } }).calls.at(-1)).toBe("npm install -g ./xreacher-0.1.0.tgz (in the download)");
    expect(run({ env: { XR_CHANNEL: "npm" } }).calls).toEqual(["npm -v", "npm prefix -g", "npm config get cache", "npm install -g xreacher@>0.0.1"]);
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