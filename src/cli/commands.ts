import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Auth } from "./auth.js";
import { FETCH_INSTALLER } from "./update.js";

/** xr's own commands, in plain words; the flags they grew from keep working. */

export const HELP = `Xreacher Pilot: an agent for outbound, in your terminal. xr and xreacher are the same command.

  xr                    start (logged in: your Xreacher Pilot; logged out: your own model key)
  xr continue           back into your latest Pilot chat (also --continue, -c)
  xr resume             pick an older Pilot chat to continue (also --resume, -r)
  xr login              sign in with your Xreacher account (free)
  xr logout             forget the login on this computer
  xr whoami             who is signed in, and which model answers
  xr update             get the newest version now (xr also does it by itself, in the background)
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
const ALONE = ["help", "version", "update", "upgrade", "continue", "resume"];
const COMMANDS = [...ALONE, "login", "logout", "whoami", "config"];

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
  return COMMANDS.find((c) => oneSlip(args[0].toLowerCase(), c));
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


/** `xr update`: the installer again (the npm release once there is one, the latest main until then). Returns the exit code. */
export function update(run: typeof spawnSync = spawnSync, platform = process.platform): number {
  const r =
    platform === "win32"
      ? run('npm install -g "xreacher@>0.0.1"', { stdio: "inherit", shell: true })
      : run("sh", ["-c", `${FETCH_INSTALLER} | sh`], {
          stdio: "inherit",
          // Not started at the end, and no sky: this is an update, not a first meeting.
          env: { ...process.env, XR_NO_START: "1", XREACHER_NO_ANIM: "1" },
        });
  return r.status ?? 1;
}
