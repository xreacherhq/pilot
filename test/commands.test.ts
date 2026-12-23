import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { command, meant, update } from "../src/cli/commands.js";
import { tmp } from "./tmp.js";

describe("xr's commands in plain words", () => {
  it("takes the word or its old flag", () => {
    expect(["help", "--help", "-h"].map((a) => command([a]))).toEqual(["help", "help", "help"]);
    expect(["version", "--version", "-v"].map((a) => command([a]))).toEqual(["version", "version", "version"]);
    expect(["update", "upgrade"].map((a) => command([a]))).toEqual(["update", "update"]);
    expect(["continue", "resume", "login", "logout", "whoami"].map((a) => command([a]))).toEqual(["continue", "resume", "login", "logout", "whoami"]);
    expect(command(["config", "host", "https://dev.example.com"])).toBe("config");
  });

  it("takes try and play with their arguments, doctor alone", () => {
    expect(command(["try"])).toBe("try");
    expect(command(["try", "acme.com", "-p"])).toBe("try");
    expect(command(["play"])).toBe("play");
    expect(command(["play", "hiring-signal", "head", "of", "sales"])).toBe("play");
    expect(command(["doctor"])).toBe("doctor");
    expect(command(["doctor", "my", "first", "email"])).toBeUndefined();
    // A lone word near try or play is a message, not a slip.
    expect(["plan", "pay", "toy", "tyr"].map((w) => meant([w]))).toEqual([undefined, undefined, undefined, undefined]);
    expect(meant(["doctr"])).toBe("doctor");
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

  it("update looks for a newer main now and builds it next to the install; npm on Windows", () => {
    const dir = tmp("xr-update-");
    const said: string[] = [];
    const calls: any[] = [];
    const build = { commit: "a".repeat(40), date: "2026-12-06T00:00:00.000Z" };
    const opts = { dir, build, checkout: false, say: (line: string) => void said.push(line) };
    /** The installer's background mode: its exit code, and the build it left as the current one. */
    const installer = (status: number | null, lands?: string) =>
      ((...a: any[]) => {
        calls.push(a);
        if (lands) {
          mkdirSync(join(dir, "builds"), { recursive: true });
          writeFileSync(join(dir, "builds", "current"), `${lands}\n`);
        }
        return { status };
      }) as any;

    expect(update(installer(0), "linux", opts)).toBe(0);
    expect(calls[0][0]).toBe("sh");
    expect(calls[0][1][1]).toContain("https://raw.githubusercontent.com/xreacherhq/pilot/main/install.sh");
    // The same mode as the daily look: told which build this is, the install on the PATH is not touched.
    expect(calls[0][2].env).toMatchObject({ XR_SIDE: "1", XR_HAVE: build.commit, XR_NO_START: "1" });
    expect(said.at(-1)).toBe("xr is up to date (build aaaaaaa).");

    expect(update(installer(0, "b".repeat(40)), "linux", opts)).toBe(0);
    expect(said.at(-1)).toBe("Updated to the latest Pilot (build bbbbbbb). It runs from the next start.");

    expect(update(installer(1), "linux", opts)).toBe(1);
    expect(said.at(-1)).toContain("Couldn't update now");

    // A checkout is updated with git, not by this.
    const before = calls.length;
    expect(update(installer(0), "linux", { ...opts, checkout: true })).toBe(0);
    expect(calls.length).toBe(before);
    expect(said.at(-1)).toContain("git pull");

    expect(update(installer(null), "win32", opts)).toBe(1);
    expect(calls.at(-1)[0]).toBe('npm install -g "xreacher@>0.0.1"');
  });
});
