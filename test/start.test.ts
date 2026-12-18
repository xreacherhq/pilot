import { InteractiveMode } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";

import { xreacherSignIn } from "../src/cli/local.js";
import { quietPiBugReports, quietPiMessages, xreacherLoginMenu } from "../src/cli/start.js";

describe("Pi's /bug hints", () => {
  it("are off in the Xreacher CLI", () => {
    const proto = InteractiveMode.prototype as any;
    // Pi still has them under these names (an upgrade that renames them fails here).
    expect(typeof proto.suggestBugReport).toBe("function");
    expect(typeof proto.recordCrash).toBe("function");
    const shown: string[] = [];
    const mode = Object.create(proto, {
      bugReportHintShown: { value: false, writable: true },
      chatContainer: { value: { addChild: (c: any) => shown.push(String(c)) } },
      ui: { value: { requestRender: () => {} } },
    });
    quietPiBugReports();
    mode.suggestBugReport();
    expect(shown).toEqual([]);
    expect(mode.recordCrash("fatal_error", new Error("x"))).toBe(false);
  });
});

describe("Pi's messages with node_modules paths", () => {
  const help = "Use /login to log into a provider via OAuth or API key. See:\n  /x/node_modules/pi/docs/providers.md\n  /x/node_modules/pi/docs/models.md";
  it("are left to Xreacher's welcome or say how to sign in; other messages still show", () => {
    const shown: string[] = [];
    const printed: unknown[][] = [];
    const proto = {
      showWarning: (m: string) => shown.push(`warning ${m}`),
      showError: (m: string) => shown.push(`error ${m}`),
      showManagedToolStatus: (s: any) => shown.push(`tool ${s.message}`),
    };
    const con = { error: (...a: unknown[]) => printed.push(a) };
    quietPiMessages(proto, con);
    quietPiMessages(proto, con); // twice is the same as once
    proto.showWarning(`No models available. ${help}`);
    proto.showWarning("tmux extended-keys is off");
    proto.showError(`No API key found for the selected model.\n\n${help}`);
    proto.showManagedToolStatus({ type: "info", message: "fd not found. Downloading..." });
    proto.showManagedToolStatus({ type: "warning", message: "Failed to download rg" });
    con.error(`\x1b[33mWarning: No models available. ${help.replace(/\n/g, "\x1b[39m\n\x1b[33m")}\x1b[39m`);
    expect(shown).toEqual([
      "warning tmux extended-keys is off",
      "error No API key found for the selected model.\n\nSign in with xr login (free), or add your own model key with /login inside xr.",
      "tool Failed to download rg",
    ]);
    expect(printed).toEqual([["\x1b[33mWarning: No models available. Sign in with xr login (free), or add your own model key with /login inside xr.\x1b[39m"]]);
    // Pi still has them under these names (an upgrade that renames them fails here).
    for (const name of ["showWarning", "showError", "showManagedToolStatus"]) expect(typeof (InteractiveMode.prototype as any)[name]).toBe("function");
  });
});

describe("the / list signed in", () => {
  it("is Pilot's commands, not Pi's session tools", async () => {
    const { cloudCommandPalette } = await import("../src/cli/start.js");
    const commands = [
      { name: "tree", description: "Navigate session tree (switch branches)" },
      { name: "share", description: "Share session via a Radius artifact or a GitHub gist" },
      { name: "bug", description: "Report a bug to the Pi developers" },
      { name: "model", description: "Select model (opens selector UI)", argumentHint: "<provider/model>" },
      { name: "resume", description: "Resume another session" },
      { name: "new", description: "Start a new session" },
      { name: "chats", description: "Pick one of your Pilot chats" },
      { value: "review", description: "a prompt template" },
    ];
    const proto: any = { createBaseAutocompleteProvider: () => ({ commands }) };
    cloudCommandPalette(proto);
    cloudCommandPalette(proto); // twice is the same as once
    const { commands: shown } = proto.createBaseAutocompleteProvider();
    expect(shown.map((c: any) => c.name ?? c.value)).toEqual(["resume", "new", "chats", "review"]);
    expect(shown[0].description).toBe("Back into one of your Pilot chats");
    expect(shown[1].description).toBe("Start a fresh chat");
    // The template keeps its own wording; /chats keeps Pilot's.
    expect(shown[2].description).toBe("Pick one of your Pilot chats");
    expect(shown[3].description).toBe("a prompt template");
  });

  it("lists the workspace's own skills after the commands, never over one", async () => {
    const { cloudCommandPalette } = await import("../src/cli/start.js");
    const commands = [{ name: "new", description: "Start a new session" }];
    const proto: any = { createBaseAutocompleteProvider: () => ({ commands }) };
    cloudCommandPalette(proto, [
      { name: "grilling", description: "Grill the user about a plan" },
      { name: "new", description: "a skill named like a command" },
    ]);
    const { commands: shown } = proto.createBaseAutocompleteProvider();
    expect(shown).toEqual([
      { name: "new", description: "Start a fresh chat" },
      { name: "grilling", description: "Grill the user about a plan" },
    ]);
  });
});

describe("/login", () => {
  const mode = (pick: (options: string[]) => string | undefined) => {
    const did: string[] = [];
    const proto: any = {
      handleLoginCommand: (ref?: string) => did.push(`pi ${ref}`),
      showLoginAuthTypeSelector: () => did.push("pi menu"),
      showStatus: (m: string) => did.push(`status ${m}`),
      showExtensionSelector: async (title: string, options: string[]) => (did.push(`${title}: ${options.length}`), pick(options)),
    };
    return { proto, did };
  };

  it("offers the Xreacher account first and Pi's providers under Other; /login <provider> stays Pi's", async () => {
    const { proto, did } = mode((o) => o[1]);
    xreacherLoginMenu(proto, () => null);
    xreacherLoginMenu(proto, () => null); // twice is the same as once
    await proto.handleLoginCommand();
    await proto.handleLoginCommand("anthropic");
    expect(did).toEqual(["Sign in with: 2", "pi menu", "pi anthropic"]);
    // Pi still has them under these names (an upgrade that renames them fails here).
    for (const name of ["handleLoginCommand", "showLoginAuthTypeSelector", "showExtensionSelector", "showStatus"]) expect(typeof (InteractiveMode.prototype as any)[name]).toBe("function");
  });

  it("signs in to Xreacher the way the first-run choice does, or says who is signed in", async () => {
    let started = 0;
    xreacherSignIn.start = () => started++;
    const out = mode((o) => o[0]);
    xreacherLoginMenu(out.proto, () => null);
    await out.proto.handleLoginCommand();
    expect(started).toBe(1);
    const inn = mode((o) => o[0]);
    xreacherLoginMenu(inn.proto, () => ({ host: "h", token: "t", email: "me@x.com" }));
    await inn.proto.handleLoginCommand();
    expect(inn.did.at(-1)).toBe("status Signed in to Xreacher as me@x.com. To switch account: xr logout, then xr login.");
    xreacherSignIn.start = undefined;
  });
});

describe("/settings, signed in", () => {
  const mode = (pick: (options: string[]) => string | undefined, theme = "xreacher-light/xreacher") => {
    const did: string[] = [];
    const proto: any = {
      showSettingsSelector: () => did.push("pi settings"),
      showExtensionSelector: async (title: string, options: string[]) => (did.push(`${title}: ${options.join(" | ")}`), pick(options)),
      showStatus: (m: string) => did.push(`status ${m}`),
      handleHotkeysCommand: () => did.push("hotkeys"),
      themeController: {
        getThemeSelection: () => theme,
        setThemeSetting: (s: string) => did.push(`theme ${s}`),
      },
      settingsManager: { getTheme: () => undefined, setTheme: (s: string) => did.push(`saved ${s}`) },
      ui: { requestRender: () => did.push("render") },
    };
    return { proto, did };
  };
  const on = async (proto: any) => {
    const { cloudSettings } = await import("../src/cli/start.js");
    const account = () => ({ host: "https://xreacher.com", token: "t", email: "me@x.com" });
    cloudSettings(proto, account, () => "https://xreacher.com");
    cloudSettings(proto, account, () => "https://xreacher.com"); // twice is the same as once
  };

  it("is Pilot's short list, and choosing the theme saves it", async () => {
    const m = mode((o) => o[0]);
    await on(m.proto);
    await m.proto.showSettingsSelector();
    // The theme row opens the look choices, not Pi's 33 settings.
    expect(m.did[0]).toBe(
      "Xreacher Pilot settings: Theme: Light / dark with the terminal | Account: me@x.com | Server: https://xreacher.com | Keyboard shortcuts",
    );
    expect(m.did).toContain("theme xreacher-light/xreacher");
    expect(m.did).toContain("saved xreacher-light/xreacher");
    expect(m.did).not.toContain("pi settings");
  });

  it("account, server and shortcuts do what they say", async () => {
    const m = mode((o) => o[1]);
    await on(m.proto);
    await m.proto.showSettingsSelector();
    expect(m.did).toContain("status Signed in to Xreacher as me@x.com. To switch account: xr logout, then xr login.");
    const s = mode((o) => o[2]);
    await on(s.proto);
    await s.proto.showSettingsSelector();
    expect(s.did).toContain("status The server this xr signs in to: change it with `xr config host <url>` in your terminal.");
    const k = mode((o) => o[3]);
    await on(k.proto);
    await k.proto.showSettingsSelector();
    expect(k.did).toContain("hotkeys");
  });
});

describe("xr --continue / --resume, logged in", () => {
  it("are taken out for the cloud chats; Pi's other flags pass through", async () => {
    const { resumeFlag } = await import("../src/cli/start.js");
    expect(resumeFlag(["--continue", "-p", "hi"])).toEqual({ resume: "last", rest: ["-p", "hi"] });
    expect(resumeFlag(["-r"])).toEqual({ resume: "pick", rest: [] });
    expect(resumeFlag(["--model", "x"])).toEqual({ resume: undefined, rest: ["--model", "x"] });
  });
});
