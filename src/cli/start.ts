import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { getAgentDir, InteractiveMode, main } from "@earendil-works/pi-coding-agent";

import { Fence } from "../bridge/fence.js";
import { bridgeExtension } from "../bridge/tools.js";
import { readAuth, type Auth } from "./auth.js";
import { cloudExtension } from "./cloud.js";
import { localExtension, xreacherSignIn } from "./local.js";

/** The tools Pi runs logged in: what the cloud may ask for, plus Pilot's dialogs. */
const CLOUD_TOOLS = "ls,read,write,edit,bash,aliasmode,xreacher_ask,xreacher_confirm";

/**
 * Pi's own "/bug" hints (after an error, and after a crash) send reports to
 * Pi's developers, not to us: Xreacher Pilot's errors are shown without them.
 */
export function quietPiBugReports(proto: any = InteractiveMode.prototype): void {
  proto.suggestBugReport = () => {};
  // No crash is recorded, so no "run /bug" instructions now or at the next start.
  proto.recordCrash = () => false;
}

/** Pi's sign-in help names files in node_modules: ours instead (it may arrive coloured line by line). */
const PI_LOGIN_HELP = /Use \/login to log into a provider via OAuth or API key\. See:[\s\S]*?models\.md/g;
export const ourLoginHelp = (text: string) => text.replace(PI_LOGIN_HELP, "Sign in with xr login (free), or add your own model key with /login inside xr.");

/**
 * Pi's messages that point into node_modules or say nothing here: the "No models available"
 * warning (the welcome and the first-run choice already say how to get a model), the
 * fd/ripgrep download lines on the first start (only a failure shows), and Pi's sign-in help
 * in errors, in the TUI and in print mode.
 */
export function quietPiMessages(proto: any = InteractiveMode.prototype, con: Pick<Console, "error"> = console): void {
  if (proto.showWarning.quiet) return;
  const { showWarning, showError, showManagedToolStatus } = proto;
  const ours = (m: unknown) => (typeof m === "string" ? ourLoginHelp(m) : m);
  proto.showWarning = Object.assign(
    function (this: unknown, message: unknown) {
      if (typeof message === "string" && message.startsWith("No models available.")) return;
      return showWarning.call(this, ours(message));
    },
    { quiet: true },
  );
  proto.showError = function (this: unknown, message: unknown) {
    return showError.call(this, ours(message));
  };
  proto.showManagedToolStatus = function (this: unknown, status: { type?: string }) {
    if (status?.type === "warning") return showManagedToolStatus.call(this, status);
  };
  const error = con.error;
  con.error = (...args: unknown[]) => error.apply(con, args.map(ours));
}

/**
 * /login: the Xreacher account first, the model providers (Pi's own menu) under "Other".
 * `/login <provider>` stays Pi's.
 */
export function xreacherLoginMenu(proto: any = InteractiveMode.prototype, account: () => Auth | null = readAuth): void {
  if (proto.handleLoginCommand.xreacher) return;
  const piLogin = proto.handleLoginCommand;
  proto.handleLoginCommand = Object.assign(
    async function (this: any, providerRef?: string) {
      if (providerRef) return piLogin.call(this, providerRef);
      const auth = account();
      const ours = auth ? `Xreacher account   signed in as ${auth.email || "you"}` : "Xreacher account   free: leads, enrichment and sending";
      const other = "Other              your own model key: Claude, OpenRouter and more";
      const pick = await this.showExtensionSelector("Sign in with", [ours, other]);
      if (pick === other) return this.showLoginAuthTypeSelector();
      if (pick !== ours) return;
      if (auth) this.showStatus(`Signed in to Xreacher as ${auth.email || "you"}. To switch account: xr logout, then xr login.`);
      else if (xreacherSignIn.start) xreacherSignIn.start();
      else this.showStatus("Run xr login in your terminal to sign in.");
    },
    { xreacher: true },
  );
}

/** Pilot's own prompt and skills, unless the user set a system prompt (flag or SYSTEM.md). */
export function localArgs(args: string[], agentDir: string, cwd: string): string[] {
  const pkg = (path: string) => fileURLToPath(new URL(`../../${path}`, import.meta.url));
  const own = args.includes("--system-prompt") || existsSync(join(agentDir, "SYSTEM.md")) || existsSync(join(cwd, ".pi", "SYSTEM.md"));
  return [...(own ? [] : ["--system-prompt", pkg("prompts/local.md")]), "--skill", pkg("skills"), ...args];
}

/**
 * Pi's agent dir gets our two themes (always the shipped ones) and, only for
 * keys that are not set yet, the Xreacher light/dark pair and a quiet start
 * (Pi's list of loaded extensions would sit under the header).
 */
export function preparePi(agentDir: string): void {
  try {
    const themes = join(agentDir, "themes");
    mkdirSync(themes, { recursive: true });
    for (const name of ["xreacher.json", "xreacher-light.json"])
      copyFileSync(new URL(`../../themes/${name}`, import.meta.url), join(themes, name));
    const path = join(agentDir, "settings.json");
    let settings: Record<string, unknown> = {};
    try {
      settings = JSON.parse(readFileSync(path, "utf8"));
    } catch (error: any) {
      if (error?.code !== "ENOENT") return; // a settings file Pi can't read either: leave it to Pi
    }
    if (!settings || typeof settings !== "object" || Array.isArray(settings)) return;
    const add = { ...(!("theme" in settings) && { theme: "xreacher-light/xreacher" }), ...(!("quietStartup" in settings) && { quietStartup: "header" }) };
    if (Object.keys(add).length) writeFileSync(path, `${JSON.stringify({ ...settings, ...add }, null, 2)}\n`);
  } catch {
    // a read-only home: Pi's own theme is fine
  }
}

/** Logged in, xr's --continue/-c (the latest chat) and --resume/-r (pick one) are about cloud chats, not Pi's local sessions. */
export function resumeFlag(args: string[]): { resume?: "last" | "pick"; rest: string[] } {
  const has = (...names: string[]) => args.some((a) => names.includes(a));
  const resume = has("-c", "--continue") ? "last" : has("-r", "--resume") ? "pick" : undefined;
  return { resume, rest: args.filter((a) => !["-c", "--continue", "-r", "--resume"].includes(a)) };
}

/** Pi's TUI, logged in (the cloud is the model) or out (the user's own key). */
export async function start(args: string[], auth: Auth | null): Promise<void> {
  quietPiBugReports();
  quietPiMessages();
  xreacherLoginMenu();
  preparePi(getAgentDir());
  const cwd = process.cwd();
  const bridge = bridgeExtension(new Fence(cwd));
  if (auth) {
    const { resume, rest } = resumeFlag(args);
    await main(["--provider", "xreacher", "--model", "pilot", "--no-session", "--tools", CLOUD_TOOLS, ...rest], {
      extensionFactories: [
        { name: "xreacher-bridge", factory: bridge },
        { name: "xreacher-cloud", factory: cloudExtension(auth, cwd, undefined, { resume }) },
      ],
    });
  } else {
    await main(localArgs(args, getAgentDir(), cwd), {
      extensionFactories: [
        { name: "xreacher-bridge", factory: bridge },
        { name: "xreacher-local", factory: localExtension() },
      ],
    });
  }
}
