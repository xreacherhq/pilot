// The end of `npm run build` in a git checkout: stamps the build with the commit it was made
// from (dist/build.json). `xr version` shows it, and xr's self-update compares it with main, so
// a package published to npm knows which commit it is. Without git (GitHub's archive of main,
// which the installer builds) this writes nothing: the installer stamps that build itself.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

try {
  const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const commit = git("rev-parse", "HEAD");
  const date = new Date(git("log", "-1", "--format=%cI")).toISOString();
  if (/^[0-9a-f]{40}$/.test(commit)) writeFileSync(new URL("../dist/build.json", import.meta.url), JSON.stringify({ commit, date }));
} catch {
  // not a checkout
}
