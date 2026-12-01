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

describe("xr --continue / --resume, logged in", () => {
  it("are taken out for the cloud chats; Pi's other flags pass through", async () => {
    const { resumeFlag } = await import("../src/cli/start.js");
    expect(resumeFlag(["--continue", "-p", "hi"])).toEqual({ resume: "last", rest: ["-p", "hi"] });
    expect(resumeFlag(["-r"])).toEqual({ resume: "pick", rest: [] });
    expect(resumeFlag(["--model", "x"])).toEqual({ resume: undefined, rest: ["--model", "x"] });
  });
});
