import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { fillPlay, findPlay, PLAYS, playList, playUsage } from "../free/plays.js";

/**
 * `xr try <site>` and `xr play <name> [args]`: the first message Pilot starts with, or a line
 * to print instead (the usage, the list of plays, the account a play needs).
 */

export type First = { message: string; print: boolean } | { say: string; code: number };

const SKILLS = fileURLToPath(new URL("../../skills/", import.meta.url));
export const TRY_USAGE = "Usage: xr try <site>   (e.g. xr try acme.com; add -p to print the result without the TUI)";

/** acme.com or https://acme.com/about: a site. "again" is not. */
const isSite = (s: string | undefined) => !!s && /^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(\/\S*)?$/i.test(s);

export function firstMessage(cmd: "try" | "play", args: string[], signedIn: boolean, dirs = { skills: SKILLS, plays: PLAYS }): First {
  const print = args.some((a) => a === "-p" || a === "--print");
  const rest = args.slice(1).filter((a) => a !== "-p" && a !== "--print");
  if (cmd === "try") {
    if (rest.length !== 1 || !isSite(rest[0])) return { say: TRY_USAGE, code: 1 };
    const skill = readFileSync(join(dirs.skills, "first-leads", "SKILL.md"), "utf8").replace(/^---[\s\S]*?---\s*/, "");
    return { message: `Find my first leads for ${rest[0]}. Follow these steps (the first-leads skill), without asking me anything unless the site can't be read:\n\n${skill}`, print };
  }
  if (!rest.length) {
    const plays = playList(dirs.plays);
    if (!plays.length) return { say: "No plays found.", code: 1 };
    const list = plays.map((p) => `  ${p.name}  ${p.title}${p.needs === "account" ? "  (needs xr login, free)" : "  (free)"}\n    ${playUsage(p)}`);
    return { say: `Plays: ready-made lead searches and campaigns. Add -p to print the result without the TUI.\n\n${list.join("\n")}`, code: 0 };
  }
  try {
    const play = findPlay(rest[0], dirs.plays);
    if (play.needs === "account" && !signedIn) return { say: `The ${play.name} play needs a free Xreacher account: run xr login, then run it again.`, code: 1 };
    return { message: fillPlay(play, rest.slice(1)), print };
  } catch (error) {
    return { say: error instanceof Error ? error.message : String(error), code: 1 };
  }
}
