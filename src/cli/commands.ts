import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { type Auth, configDir } from "./auth.js";
import { type Build, CHECKOUT, FETCH_INSTALLER, thisBuild } from "./update.js";

/** xr's own commands, in plain words; the flags they grew from keep working. */

export const HELP = `Xreacher Pilot: an agent for outbound, in your terminal. xr and xreacher are the same command.

  xr                    start (logged in: your Xreacher Pilot; logged out: your own model key)
  xr continue           back into your latest Pilot chat (also --continue, -c)
  xr resume             pick an older Pilot chat to continue (also --resume, -r)
  xr try <site>         find ~25 real leads for a website, with draft openers and a CSV (no signup)
  xr play [name] [args] list the plays, or run one (ready-made lead searches and campaigns)
  xr doctor             check the setup, with the fix for anything wrong
  xr connect            add Pilot's tools to Claude Code, Codex and Claude Desktop (runs on your plan)
  xr mcp                Pilot's tools as an MCP server (what xr connect adds)
  xr worker             keep sending queued emails and reading replies (leave it running)
  xr login              sign in with your Xreacher account (free)
  xr logout             forget the login on this computer
  xr whoami             who is signed in, and which model answers
  xr update             get the newest version now (xr also does it by itself, once a day)
  xr config host [url]  the Xreacher server to sign in to (XREACHER_HOST wins)
  xr config ask on|off  ask before a risky shell command (off: commands just run)
  xr config autoupdate on|off  keep xr up to date in the background (on)
  xr version            this version and the build it is (--version, -v: the number only)
  xr help               this list (also --help, -h)

Inside xr: / lists the commands, ! runs a shell command, esc stops Pilot.
XREACHER_NO_ANIM=1 starts without the animation. Built on Pi.
Not affiliated with Anthropic.`;

const FLAGS: Record<string, string> = { "--help": "help", "-h": "help", "--version": "version", "-v": "version" };
/** Commands only as the one word after xr: `xr continue with the Berlin list` is a message for Pilot. */
const ALONE = ["help", "version", "update", "upgrade", "continue", "resume", "connect", "mcp", "worker", "doctor"];
/** try and play take their own arguments (a site, a play's name and values). */
const WITH_ARGS = ["try", "play"];
const COMMANDS = [...ALONE, "login", "logout", "whoami", "config", ...WITH_ARGS];

/** The command the arguments ask for, or undefined: start Pilot (anything else is Pi's, or a message). */
export function command(args: string[]): string | undefined {
  const first = args[0];
  if (FLAGS[first]) return FLAGS[first];
  if (!COMMANDS.includes(first) || (ALONE.includes(first) && args.length > 1)) return undefined;
  return first === "upgrade" ? "update" : first;
}

/** One typing slip apart: a letter wrong, missing or extra, or two swapped. */
function oneSlip(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return short.slice(i) === long.slice(i + 1);
}

/** A lone word one slip away from a command (xr logn, xr hlep): the command it meant. Anything else is a message for Pilot. */
export function meant(args: string[]): string | undefined {
  if (args.length !== 1 || !/^[a-z]{3,}$/i.test(args[0])) return undefined;
  // Not try or play: "plan", "pay" or "toy" alone are more likely a message.
  return COMMANDS.find((c) => !WITH_ARGS.includes(c) && oneSlip(args[0].toLowerCase(), c));
}

/** `xr whoami`: who is signed in, and which model answers. */
export function whoami(auth: Auth | null, agentDir: string): string {
  if (auth) return `${auth.email || "signed in"} on ${auth.host}\nModel: Xreacher Pilot, in your Xreacher workspace`;
  let model = "";
  try {
    const settings = JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8"));
    if (settings.defaultProvider && settings.defaultModel) model = `${settings.defaultProvider}/${settings.defaultModel}`;
  } catch {
    // no model picked yet
  }
  return `Not signed in (local mode). Run xr login.\nModel: ${model ? `${model}, on your own key` : "none yet (inside xr: /login for a key, /model to pick)"}`;
}


/**
 * `xr update`: the daily background look (cli/update.ts), now and in front. Main's newest build
 * goes next to the install and runs from the next start; the install on the PATH stays as it
 * is. Returns the exit code.
 */
export function update(
  run: typeof spawnSync = spawnSync,
  platform = process.platform,
  opts: { dir?: string; build?: Build | null; checkout?: boolean; say?: (line: string) => void } = {},
): number {
  const { dir = configDir(), build = thisBuild(), checkout = CHECKOUT, say = console.log } = opts;
  // No shell for the installer on Windows: npm's release is the update there.
  if (platform === "win32") return run('npm install -g "xreacher@>0.0.1"', { stdio: "inherit", shell: true }).status ?? 1;
  if (checkout) return say("This xr is a checkout of the repo (or an npx run): update it with git pull and npm run build."), 0;
  const current = () => {
    try {
      return readFileSync(join(dir, "builds", "current"), "utf8").trim();
    } catch {
      return "";
    }
  };
  const before = current();
  say("Looking for a newer Pilot...");
  // The installer is fetched whole first: without it (no network) this is a failure, not "nothing new".
  const r = run("sh", ["-c", `s=$(${FETCH_INSTALLER}) && [ -n "$s" ] || exit 1; printf '%s\\n' "$s" | sh`], {
    stdio: ["ignore", "ignore", "inherit"],
    env: { ...process.env, XR_SIDE: "1", XR_HAVE: build?.commit ?? "", XR_NO_START: "1", XREACHER_NO_ANIM: "1" },
  });
  const after = current();
  if (r.status !== 0) return say("Couldn't update now (no network, or the build failed). xr tries again by itself, once a day."), 1;
  if (after && after !== before && after !== build?.commit) say(`Updated to the latest Pilot (build ${after.slice(0, 7)}). It runs from the next start.`);
  else say(`xr is up to date${build ? ` (build ${build.commit.slice(0, 7)})` : ""}.`);
  return 0;
}
