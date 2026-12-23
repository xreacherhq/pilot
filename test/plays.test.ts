import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

process.env.XREACHER_DIR = mkdtempSync(join(tmpdir(), "xr-plays-"));
process.env.XR_NO_SENDER = "1";
const { fillPlay, parsePlay, playList, playUsage } = await import("../src/free/plays.js");
const { firstMessage, TRY_USAGE } = await import("../src/cli/first.js");
const { FREE_TOOLS } = await import("../src/free/tools.js");
const { tmp } = await import("./tmp.js");

const RIVAL = `---
name: competitor-engagers
title: People who engage with a competitor's posts
description: one line
args: rival            # space-separated names, in order; may be empty
channels: x linkedin   # any of x linkedin telegram email
needs: account         # free or account
---
Find people who like {{rival}}'s posts. Then write to them about {{ rival }}.
`;

/** A plays folder with the competitor play (needs an account) and one free play without args. */
const fixture = () => {
  const plays = tmp("xr-play-fixture-");
  writeFileSync(join(plays, "competitor-engagers.md"), RIVAL);
  writeFileSync(join(plays, "warm.md"), "---\nname: warm\ntitle: Your own followers\nargs:\nchannels: x\nneeds: free\n---\nDM my followers.\n");
  writeFileSync(join(plays, "notes.txt"), "not a play");
  const skills = tmp("xr-skill-fixture-");
  mkdirSync(join(skills, "first-leads"));
  writeFileSync(join(skills, "first-leads", "SKILL.md"), "---\nname: first-leads\ndescription: d\n---\n# Steps\nRead the site.\n");
  return { plays, skills };
};

describe("plays", () => {
  it("reads the frontmatter, comments out", () => {
    expect(parsePlay(RIVAL)).toEqual({
      name: "competitor-engagers",
      title: "People who engage with a competitor's posts",
      description: "one line",
      args: ["rival"],
      channels: ["x", "linkedin"],
      needs: "account",
      body: "Find people who like {{rival}}'s posts. Then write to them about {{ rival }}.",
    });
    expect(parsePlay("no frontmatter")).toBeNull();
    expect(playList(fixture().plays).map((p) => [p.name, p.args])).toEqual([["competitor-engagers", ["rival"]], ["warm", []]]);
  });

  it("fills the placeholders in order or by name; a missing one is the usage", () => {
    const p = parsePlay(RIVAL)!;
    expect(playUsage(p)).toBe("xr play competitor-engagers <rival>");
    expect(fillPlay(p, ["Acme", "Corp"])).toBe("Find people who like Acme Corp's posts. Then write to them about Acme Corp.");
    expect(fillPlay(p, { rival: "Acme" })).toContain("about Acme.");
    expect(() => fillPlay(p, [])).toThrow("Usage: xr play competitor-engagers <rival>");
  });

  it("ships hiring-signal: free, email, one role", () => {
    const p = playList().find((x) => x.name === "hiring-signal")!;
    expect(p).toMatchObject({ needs: "free", channels: ["email"], args: ["role"] });
    expect(fillPlay(p, ["SDR"])).not.toContain("{{");
  });

  it("xr play lists, runs, asks for a missing arg and keeps account plays for signed-in users", () => {
    const dirs = fixture();
    const list: any = firstMessage("play", ["play"], false, dirs);
    expect(list.code).toBe(0);
    expect(list.say).toContain("competitor-engagers  People who engage with a competitor's posts  (needs xr login, free)\n    xr play competitor-engagers <rival>");
    expect(list.say).toContain("warm  Your own followers  (free)");
    expect(firstMessage("play", ["play", "competitor-engagers"], true, dirs)).toEqual({ say: "Usage: xr play competitor-engagers <rival>", code: 1 });
    const gate: any = firstMessage("play", ["play", "competitor-engagers", "Acme"], false, dirs);
    expect(gate.code).toBe(1);
    expect(gate.say).toContain("xr login");
    expect(gate.say.split("\n")).toHaveLength(1);
    expect(firstMessage("play", ["play", "competitor-engagers", "Acme", "-p"], true, dirs)).toMatchObject({ print: true, message: expect.stringContaining("like Acme's posts") });
    expect(firstMessage("play", ["play", "warm"], false, dirs)).toEqual({ message: "DM my followers.", print: false });
    expect((firstMessage("play", ["play", "nope"], false, dirs) as any).say).toContain('No play "nope"');
  });

  it("xr try needs a site and starts with the first-leads steps", () => {
    const dirs = fixture();
    for (const args of [["try"], ["try", "again"], ["try", "a.com", "b.com"]]) expect(firstMessage("try", args, false, dirs)).toEqual({ say: TRY_USAGE, code: 1 });
    const go: any = firstMessage("try", ["try", "https://acme.com", "--print"], false, dirs);
    expect(go.print).toBe(true);
    expect(go.message).toContain("first leads for https://acme.com");
    expect(go.message).toContain("# Steps\nRead the site.");
    expect(go.message).not.toContain("name: first-leads");
    // The shipped skill.
    expect((firstMessage("try", ["try", "acme.com"], false) as any).message).toContain("xr login");
  });

  it("list_plays and get_play serve them over MCP; account plays say how to sign in", async () => {
    const tool = (n: string) => FREE_TOOLS.find((t) => t.name === n)!;
    expect(await tool("list_plays").run({})).toContainEqual(expect.objectContaining({ name: "hiring-signal", usage: "xr play hiring-signal <role>" }));
    expect(await tool("get_play").run({ name: "hiring-signal", args: { role: "SDR" } })).toContain("the list `hiring-signal SDR`");
    await expect(tool("get_play").run({ name: "hiring-signal" })).rejects.toThrow("Usage");
  });
});
