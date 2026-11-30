#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { clearAuth, configDir, defaultHost, readAuth } from "./auth.js";
import { login } from "./login.js";

/**
 * xr / xreacher. No Pi import up here: Pi reads its config dir and switches
 * from the environment, so they are set before it loads.
 */

const HELP = `Xreacher Pilot: an agent for outbound, in your terminal.

  xr               start (logged in: your Xreacher Pilot; logged out: your own model key)
  xr login         sign in with your Xreacher account (free)
  xr logout        forget the login on this computer
  xr whoami        who is signed in
  xr --version     this version
  xr --help        this help, then Pi's own options below

Not affiliated with Anthropic.`;

const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 19)) {
  console.error(`Xreacher Pilot needs Node 22.19 or newer (this is ${process.versions.node}).`);
  process.exit(1);
}

const args = process.argv.slice(2);
const cmd = args[0];

if (cmd === "--version" || cmd === "-v") {
  const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
  console.log(pkg.version);
} else if (cmd === "login") {
  try {
    const auth = await login(defaultHost());
    console.log(`Signed in as ${auth.email || "you"}. Run xr to start.`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
} else if (cmd === "logout") {
  clearAuth();
  console.log("Logged out on this computer. (Revoke the key on Xreacher's API keys page to end it everywhere.)");
} else if (cmd === "whoami") {
  const auth = readAuth();
  console.log(auth ? `${auth.email || "signed in"} on ${auth.host}` : "Not signed in (local mode). Run xr login.");
} else {
  if (cmd === "--help" || cmd === "-h") console.log(`${HELP}\n`);
  process.env.PI_CODING_AGENT_DIR ??= join(configDir(), "agent");
  process.env.PI_TELEMETRY ??= "0";
  process.env.PI_SKIP_VERSION_CHECK ??= "1";
  const { start } = await import("./start.js");
  await start(args, readAuth());
}
