#!/usr/bin/env node
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { browser } from "../browser/driver.js";
import { clearAuth, configDir, defaultHost, readAuth, setHost } from "./auth.js";
import { login } from "./login.js";

/**
 * xr / xreacher. No Pi import up here: Pi reads its config dir and switches
 * from the environment, so they are set before it loads.
 */

const HELP = `Xreacher Pilot: an agent for outbound, in your terminal.

  xr                    start (logged in: your Xreacher Pilot; logged out: your own model key)
  xr --continue, -c     back into your latest Pilot chat (/resume inside xr picks any chat)
  xr --resume, -r       pick an older Pilot chat to continue
  xr login              sign in with your Xreacher account (free)
  xr logout             forget the login on this computer
  xr whoami             who is signed in
  xr config host [url]  the Xreacher server to sign in to (XREACHER_HOST wins)
  xr --version          this version

Inside xr: / lists the commands, ! runs a shell command, esc stops Pilot.
XREACHER_NO_ANIM=1 starts without the animation. Built on Pi.
Not affiliated with Anthropic.`;

const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 19)) {
  console.error(`Xreacher Pilot needs Node 22.19 or newer (this is ${process.versions.node}).`);
  process.exit(1);
}

const args = process.argv.slice(2);
const cmd = args[0];
// Before Pi makes it with the default mode: the login lives here.
try {
  mkdirSync(configDir(), { recursive: true, mode: 0o700 });
} catch {
  // a read-only home: Pi and the login say so later
}

if (cmd === "--version" || cmd === "-v") {
  const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
  console.log(pkg.version);
} else if (cmd === "--help" || cmd === "-h") {
  console.log(HELP);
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
} else if (cmd === "whoami") {
  const auth = readAuth();
  console.log(auth ? `${auth.email || "signed in"} on ${auth.host}` : "Not signed in (local mode). Run xr login.");
} else if (cmd === "config") {
  try {
    if (args[1] === "host" && args[2]) console.log(`Host: ${setHost(args[2])}. Run xr login to sign in there.`);
    else if (args[1] === "host") console.log(defaultHost());
    else console.log(`host: ${defaultHost()}\n\nxr config host <url>  sign in to another Xreacher server`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
} else {
  await startPilot(args, readAuth());
}

/** Pi's TUI, after the switches Pi reads from the environment when it loads. */
async function startPilot(argv: string[], auth: ReturnType<typeof readAuth>): Promise<void> {
  process.env.PI_CODING_AGENT_DIR ??= join(configDir(), "agent");
  process.env.PI_TELEMETRY ??= "0";
  process.env.PI_SKIP_VERSION_CHECK ??= "1";
  const { start } = await import("./start.js");
  await start(argv, auth);
}
