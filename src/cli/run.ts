import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { browser } from "../browser/driver.js";
import { askFirst, autoUpdate, clearAuth, configDir, defaultHost, readAuth, setAsk, setAutoUpdate, setHost } from "./auth.js";
import { command, HELP, meant, update, whoami } from "./commands.js";
import { login } from "./login.js";
import { checkForUpdate, thisBuild, updatedNote, versionText } from "./update.js";

/**
 * xr / xreacher (main.ts starts this build's, or a newer build's, run). No Pi import up here:
 * Pi reads its config dir and switches from the environment, so they are set before it loads.
 */

const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 19)) {
  console.error(`Xreacher Pilot needs Node 22.19 or newer (this is ${process.versions.node}).`);
  process.exit(1);
}

const args = process.argv.slice(2);
// xr's own commands (plain words or their old flags); `xr browser` is the cloud sandbox's.
const cmd = command(args) ?? (args[0] === "browser" ? "browser" : undefined);
// Before Pi makes it with the default mode: the login lives here.
try {
  mkdirSync(configDir(), { recursive: true, mode: 0o700 });
} catch {
  // a read-only home: Pi and the login say so later
}

if (cmd === "version") {
  const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
  // The flag is the bare number (scripts and the installer read it); the word says which build, too.
  console.log(args[0] === "version" ? versionText(pkg.version, thisBuild()) : pkg.version);
} else if (cmd === "help") {
  console.log(HELP);
} else if (cmd === "mcp") {
  await (await import("./mcp.js")).serveMcp();
} else if (cmd === "worker") {
  const { startSender, outboxStatus } = await import("../free/outbox.js");
  const s = outboxStatus();
  console.log(`Sending queued emails and reading replies (${s.mailboxes.length} mailbox${s.mailboxes.length === 1 ? "" : "es"}, ${s.counts.queued ?? 0} queued). Leave this running; ctrl+c stops it.`);
  startSender((line) => console.log(`${new Date().toLocaleTimeString()}  ${line}`));
  setInterval(() => {}, 1 << 30);
} else if (cmd === "connect") {
  const lines = (await import("./mcp.js")).connect();
  console.log(`${lines.join("\n")}\n\nIn any of them, ask for leads, outreach or a campaign plan: Pilot's tools and skills are there, on your own plan.`);
} else if (cmd === "update") {
  process.exit(update());
} else if (cmd === "continue" || cmd === "resume") {
  await startPilot([`--${cmd}`], readAuth());
} else if (cmd === "login") {
  const look = process.stdout.isTTY ? (await import("./splash.js")).loginLook() : null;
  // In a terminal Pilot starts right after (the first-run choice, XR_CHAINED, starts it itself).
  const go = !process.env.XR_CHAINED && process.stdin.isTTY && process.stdout.isTTY;
  try {
    const auth = await login(defaultHost(), look ? { show: look.show, ask: look.ask, wrong: look.wrong } : {});
    const line = `Signed in as ${auth.email || "you"}.${go || process.env.XR_CHAINED ? " Starting Pilot…" : " Run xr to start."}`;
    if (look) look.done(line, true);
    else console.log(line);
  } catch (error) {
    const said = error instanceof Error ? error.message : String(error);
    if (look) look.done(said, false);
    else console.error(said);
    process.exit(1);
  }
  if (go) await startPilot([], readAuth());
} else if (cmd === "logout") {
  clearAuth();
  console.log("Logged out on this computer. (Revoke the key on Xreacher's API keys page to end it everywhere.)");
} else if (cmd === "browser") {
  // The cloud sandbox runs this (`PILOT_BROWSER_LANE=cloud xr browser '<json>'`):
  // AliasMode and the relay are in the same VM. On a computer it uses their own.
  const fromArgs = args.slice(1).join(" ").trim();
  const raw = fromArgs || (await new Promise<string>((resolve) => {
    let text = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (d) => (text += d)).on("end", () => resolve(text));
  }));
  try {
    const lane = process.env.PILOT_BROWSER_LANE === "cloud" ? "cloud" : "local";
    const relay = { host: "127.0.0.1", port: Number(process.env.PILOT_RELAY_PORT || 3128) };
    console.log(await browser(JSON.parse(raw), lane === "cloud" ? { lane, relay } : { lane }));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
} else if (cmd === "doctor") {
  const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
  const { text, ok } = await (await import("./doctor.js")).doctor(pkg.version);
  console.log(text);
  process.exit(ok ? 0 : 1);
} else if (cmd === "try" || cmd === "play") {
  const first = (await import("./first.js")).firstMessage(cmd, args, !!readAuth());
  if ("say" in first) {
    (first.code ? console.error : console.log)(first.say);
    process.exit(first.code);
  }
  // Print mode and the cloud take it as Pi's message; local mode sends it once a model is there (the first-run choice comes first).
  if (first.print) await startPilot(["-p", first.message], readAuth());
  else await startPilot([], readAuth(), first.message);
} else if (cmd === "whoami") {
  console.log(whoami(readAuth(), process.env.PI_CODING_AGENT_DIR ?? join(configDir(), "agent")));
} else if (cmd === "config") {
  try {
    if (args[1] === "host" && args[2]) console.log(`Host: ${setHost(args[2])}. Run xr login to sign in there.`);
    else if (args[1] === "host") console.log(defaultHost());
    else if (args[1] === "ask" && (args[2] === "on" || args[2] === "off")) {
      setAsk(args[2] === "on");
      console.log(args[2] === "on" ? "Pilot asks before a risky command (rm -r, sudo, git push and the like)." : "Pilot runs commands without asking.");
    } else if (args[1] === "ask") console.log(askFirst() ? "on" : "off");
    else if (args[1] === "autoupdate" && (args[2] === "on" || args[2] === "off")) {
      setAutoUpdate(args[2] === "on");
      console.log(args[2] === "on" ? "xr keeps itself up to date in the background." : "xr stays on this build until you run xr update.");
    } else if (args[1] === "autoupdate") console.log(autoUpdate() ? "on" : "off");
    else
      console.log(
        `host: ${defaultHost()}\nask: ${askFirst() ? "on" : "off"}\nautoupdate: ${autoUpdate() ? "on" : "off"}\n\nxr config host <url>         sign in to another Xreacher server\nxr config ask on|off         ask before a risky shell command (off: commands just run)\nxr config autoupdate on|off  keep xr up to date in the background (on)`,
      );
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
} else if (meant(args)) {
  // A slip of the keyboard, not a message for Pilot.
  console.error(`xr doesn't know "${args[0]}". Did you mean: xr ${meant(args)}\n\n${HELP.split("\n\n")[1]}`);
  process.exit(1);
} else {
  await startPilot(args, readAuth());
}

/** Pi's TUI, after the switches Pi reads from the environment when it loads. */
async function startPilot(argv: string[], auth: ReturnType<typeof readAuth>, first?: string): Promise<void> {
  // This start runs a build the background update made: say so once. Then look for the next (once a day, never waited for).
  const updated = process.stdout.isTTY ? updatedNote() : null;
  if (updated) console.log(updated);
  checkForUpdate();
  process.env.PI_CODING_AGENT_DIR ??= join(configDir(), "agent");
  process.env.PI_TELEMETRY ??= "0";
  process.env.PI_SKIP_VERSION_CHECK ??= "1";
  const { start } = await import("./start.js");
  await start(argv, auth, first);
}
