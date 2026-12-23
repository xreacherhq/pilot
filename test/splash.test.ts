import { execFileSync } from "node:child_process";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { visibleWidth } from "@earendil-works/pi-tui";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { buildScene, colorMode, frame, header, mountSplash, painter, T, workingFrames, choice, type SplashInfo } from "../src/cli/splash.js";
import { preparePi } from "../src/cli/start.js";
import { tmp } from "./tmp.js";

const long: SplashInfo[] = [
  { mode: "cloud", version: "0.1.0", email: "a.very.long.name+outbound@some-agency-with-a-long-domain.example.com", folder: "~/clients/acme/outbound/2026/q4/really-long-folder-name" },
  { mode: "local", version: "0.1.0", model: "claude-sonnet-4-5-20250929 (anthropic)", folder: "~/项目/外展" },
  { mode: "local", version: "0.1.0", folder: "/" },
];

describe("xr header", () => {
  it("never draws a line wider than the terminal (pi-tui throws on one)", () => {
    for (const mode of ["24", "none"] as const)
      for (const rows of [40, 24, 18])
        for (const info of long) {
          const h = header({ rows: () => rows, info, paint: painter(mode) });
          for (let width = 30; width <= 220; width += 7)
            for (const t of [0.3, 1.0, 1.7, 2.2, 99])
              for (const line of h.render(width, t)) expect(visibleWidth(line), `${width} cols, t=${t}`).toBeLessThanOrEqual(width);
        }
    for (let width = 30; width <= 220; width += 7) for (const sel of [0, 1]) for (const line of choice(width, sel, painter("24"))) expect(visibleWidth(line)).toBeLessThanOrEqual(width);
  });

  it("has no escape codes without colour", () => {
    const h = header({ rows: () => 40, info: long[0], paint: painter("none") });
    for (const t of [0.5, 1.5, 99]) expect(h.render(120, t).join("\n")).not.toContain("\x1b");
    expect(workingFrames(painter("none")).join("")).not.toContain("\x1b");
  });

  it("fits the screen with what sits below it: 11 sky rows signed in at 80x24, 8 with the first-run choice", () => {
    const paint = painter("24");
    const cloud = header({ rows: () => 24, info: { ...long[0] }, paint }).render(80, 99);
    expect(cloud.length).toBe(11 + 1 + 5);
    const first = header({ rows: () => 24, info: { ...long[2], choosing: true }, paint }).render(80, 99);
    // 1 blank above, the header, 1 blank and the choice, Pi's 2-line footer
    expect(1 + first.length + 1 + choice(80, 0, paint).length + 2).toBeLessThanOrEqual(24);
    expect(first.length).toBe(8 + 1 + 1);
    // Resized taller: sized again.
    let rows = 18;
    const h = header({ rows: () => rows, info: { ...long[0] }, paint });
    expect(h.render(100, 99).length).toBe(7); // the narrow layout
    rows = 45;
    expect(h.render(100, 99).length).toBe(17);
  });

  it("wraps the choice's words instead of cutting them", () => {
    for (const width of [44, 50, 66, 80]) expect(choice(width, 0, painter("none")).join("\n"), `${width} cols`).not.toContain("…");
  });

  it("keeps the working indicator one width", () => {
    const widths = new Set(workingFrames(painter("24")).map(visibleWidth));
    expect([...widths]).toEqual([8]);
  });

  it("has colour only in a terminal, without NO_COLOR or TERM=dumb", () => {
    expect(colorMode({}, false)).toBe("none");
    expect(colorMode({ NO_COLOR: "1" }, true)).toBe("none");
    expect(colorMode({ TERM: "dumb" }, true)).toBe("none");
    expect(colorMode({}, true, "truecolor")).toBe("24");
    expect(colorMode({ COLORTERM: "truecolor" }, true, "256color")).toBe("256");
    expect(colorMode({ COLORTERM: "truecolor" }, true)).toBe("24");
  });
});

describe("the splash in Pi", () => {
  const saved = { ...process.env };
  const tty = Object.getOwnPropertyDescriptor(process.stdout, "isTTY");
  beforeEach(() => {
    process.env.XREACHER_DIR = tmp("xr-splash-");
    for (const k of ["NO_COLOR", "CI", "XREACHER_NO_ANIM", "XR_NO_ANIM"]) delete process.env[k];
  });
  afterEach(() => {
    process.env = { ...saved };
    if (tty) Object.defineProperty(process.stdout, "isTTY", tty);
    else delete (process.stdout as any).isTTY;
  });

  /** A Pi stand-in: the header factory runs at once; renders and input hooks are counted. */
  function pi(isTTY: boolean) {
    Object.defineProperty(process.stdout, "isTTY", { value: isTTY, configurable: true });
    const seen = { renders: 0, hooks: 0, title: "", frames: [] as string[] };
    let component: any;
    const tui = { terminal: { rows: 40, columns: 120 }, requestRender: () => seen.renders++, render: (): string[] => [] };
    const ui = {
      theme: { name: "xreacher", getColorMode: () => "truecolor" },
      setTitle: (t: string) => (seen.title = t),
      setWorkingIndicator: (o: any) => (seen.frames = o.frames),
      setWorkingMessage: () => {},
      setHeader: (f: any) => (component = f(tui)),
      onTerminalInput: () => (seen.hooks++, () => {}),
    };
    return { ctx: { ui, mode: "tui" } as any, seen, tui, render: () => component.render(120) as string[], dispose: () => component.dispose() };
  }
  const info = (): SplashInfo => ({ mode: "cloud", version: "0.1.0", email: "you@example.com", folder: "~/outbound" });
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it("animates in a colour terminal and keeps living, until the chat would push it off screen", async () => {
    const p = pi(true);
    const s = mountSplash(p.ctx, info(), { animate: true });
    expect(p.seen.hooks).toBe(1); // any key skips the intro
    await wait(200);
    expect(p.seen.renders).toBeGreaterThan(1);
    expect(p.seen.title).toBe("xr — ~/outbound");
    expect(p.seen.frames).toHaveLength(9);
    // The chat grows past the screen: it goes still for good.
    p.tui.render = () => Array.from({ length: 60 }, () => "");
    await s.landed;
    await wait(120);
    const after = p.seen.renders;
    await wait(150);
    expect(p.seen.renders).toBe(after);
    p.dispose();
  });

  it("keeps the sky moving after the intro only while it plays (ambient), else it stays still", () => {
    const scene = buildScene(120, 11);
    const text = (g: ReturnType<typeof frame>) => g.map((row) => row.map((c) => c[0] + (c[1] ?? "")).join("")).join("\n");
    const still = [T.end + 5, T.end + 6.3, T.end + 9.1].map((t) => text(frame(scene, t)));
    expect(new Set(still).size).toBe(1);
    const moving = Array.from({ length: 40 }, (_, i) => text(frame(scene, T.end + 1 + i * 0.25, true)));
    expect(new Set(moving).size).toBeGreaterThan(20);
    // A message out, a flare, and somewhere a reply back in mint.
    expect(moving.some((m) => m.includes("✦ice") || m.includes("✦white"))).toBe(true);
    expect(moving.some((m) => m.includes("mint"))).toBe(true);
  });

  it("shows the last frame at once without a terminal, with NO_COLOR or XREACHER_NO_ANIM", async () => {
    for (const setup of [() => pi(false), () => ((process.env.NO_COLOR = "1"), pi(true)), () => ((process.env.XREACHER_NO_ANIM = "1"), pi(true))]) {
      const p = setup();
      const s = mountSplash(p.ctx, info(), { animate: true });
      await s.landed;
      await wait(120);
      expect(p.seen.renders).toBe(0);
      expect(p.seen.hooks).toBe(0);
      expect(p.render().join("\n")).toContain("signed in");
      delete process.env.NO_COLOR;
      delete process.env.XREACHER_NO_ANIM;
    }
  });

  it("plays in full once per version, then from the messages on", () => {
    for (const expected of [true, false]) {
      const p = pi(true);
      mountSplash(p.ctx, info(), { animate: true });
      // At t=0 only stars and leads show; from 1.1 s the wordmark is there.
      expect(p.render().join("").includes("▀██▀")).toBe(!expected);
      p.dispose();
    }
    expect(readFileSync(join(process.env.XREACHER_DIR!, "splash-seen"), "utf8").trim()).toBe(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version);
  });
});

describe("Pi settings", () => {
  it("get the Xreacher themes, and only settings that are not set yet", () => {
    const dir = tmp("xr-agent-");
    preparePi(dir);
    expect(JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"))).toEqual({ theme: "xreacher-light/xreacher", quietStartup: "header" });
    expect(JSON.parse(readFileSync(join(dir, "themes", "xreacher.json"), "utf8")).name).toBe("xreacher");
    expect(JSON.parse(readFileSync(join(dir, "themes", "xreacher-light.json"), "utf8")).name).toBe("xreacher-light");

    writeFileSync(join(dir, "settings.json"), JSON.stringify({ theme: "dark", hideThinkingBlock: true }));
    preparePi(dir);
    expect(JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"))).toEqual({ theme: "dark", hideThinkingBlock: true, quietStartup: "header" });

    writeFileSync(join(dir, "settings.json"), "{ not json");
    preparePi(dir);
    expect(readFileSync(join(dir, "settings.json"), "utf8")).toBe("{ not json");
  });

  it("themes load in Pi and set every colour Pi's own theme sets", async () => {
    const pi = "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme";
    const { loadThemeFromPath } = await import(`${pi}/theme.js`);
    const dark = JSON.parse(readFileSync(join(__dirname, pi, "dark.json"), "utf8"));
    for (const name of ["xreacher", "xreacher-light"]) {
      const path = join(__dirname, "..", "themes", `${name}.json`);
      expect(loadThemeFromPath(path, "truecolor").name).toBe(name);
      expect(Object.keys(JSON.parse(readFileSync(path, "utf8")).colors).sort()).toEqual(Object.keys(dark.colors).sort());
    }
  });

  it("ship in the npm package", () => {
    // Packed from a copy that has no scripts. In the repo itself npm 10 (Node 22) runs `prepare`
    // even with --ignore-scripts: a rebuild that empties dist/ under the tests running beside this one.
    const root = join(__dirname, "..");
    const copy = tmp("xr-pack-");
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    writeFileSync(join(copy, "package.json"), JSON.stringify({ ...pkg, scripts: {} }));
    for (const f of pkg.files as string[]) cpSync(join(root, f), join(copy, f), { recursive: true });
    const out = execFileSync("npm", ["pack", "--dry-run", "--json"], { cwd: copy, encoding: "utf8" });
    const files = JSON.parse(out)[0].files.map((f: any) => f.path);
    expect(files).toEqual(expect.arrayContaining(["themes/xreacher.json", "themes/xreacher-light.json", "dist/cli/splash.js", "dist/cli/main.js"]));
  });
});
