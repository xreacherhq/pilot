import { InteractiveMode } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";

import { quietPiBugReports, quietPiMessages } from "../src/cli/start.js";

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
