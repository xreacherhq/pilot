import { InteractiveMode } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";

import { quietPiBugReports } from "../src/cli/start.js";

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
