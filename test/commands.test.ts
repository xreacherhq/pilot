import { describe, expect, it } from "vitest";

import { command, meant, update } from "../src/cli/commands.js";

describe("xr's commands in plain words", () => {
  it("takes the word or its old flag", () => {
    expect(["help", "--help", "-h"].map((a) => command([a]))).toEqual(["help", "help", "help"]);
    expect(["version", "--version", "-v"].map((a) => command([a]))).toEqual(["version", "version", "version"]);
    expect(["update", "upgrade"].map((a) => command([a]))).toEqual(["update", "update"]);
    expect(["continue", "resume", "login", "logout", "whoami"].map((a) => command([a]))).toEqual(["continue", "resume", "login", "logout", "whoami"]);
    expect(command(["config", "host", "https://dev.example.com"])).toBe("config");
  });

  it("leaves a sentence, Pi's flags and Pi's own commands alone", () => {
    expect(command([])).toBeUndefined();
    expect(command(["find 50 founders in Berlin"])).toBeUndefined();
    expect(command(["continue", "with", "the", "Berlin", "list"])).toBeUndefined();
    expect(command(["help", "me", "write", "a", "first", "message"])).toBeUndefined();
    expect(command(["update", "npm:some-extension"])).toBeUndefined(); // Pi's package update
    expect(command(["-c"])).toBeUndefined(); // start.ts takes it for the cloud chats
    expect(command(["-p", "Import leads.csv"])).toBeUndefined();
  });

  it("knows a slip of the keyboard from a message", () => {
    expect(["hlep", "hepl", "helpp", "hel", "logn", "loginn", "updte", "whoam", "verison", "LOGOUT1"].map((w) => meant([w]))).toEqual([
      "help", "help", "help", "help", "login", "login", "update", "whoami", "version", undefined,
    ]);
    for (const message of [["hello"], ["hi"], ["status"], ["leads"], ["hlep", "me"], ["find founders"]]) expect(meant(message), message.join(" ")).toBeUndefined();
  });

  it("update runs the installer again without starting Pilot; npm on Windows", () => {
    const calls: any[] = [];
    const run = ((...a: any[]) => (calls.push(a), { status: 0 })) as any;
    expect(update(run, "linux")).toBe(0);
    expect(calls[0][0]).toBe("sh");
    expect(calls[0][1][1]).toContain("https://raw.githubusercontent.com/xreacherhq/pilot/main/install.sh");
    expect(calls[0][2].env.XR_NO_START).toBe("1");
    expect(update(((...a: any[]) => (calls.push(a), { status: null })) as any, "win32")).toBe(1);
    expect(calls[1][0]).toBe('npm install -g "xreacher@>0.0.1"');
  });
});
