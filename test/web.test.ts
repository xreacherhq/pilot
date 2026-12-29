import { EventEmitter } from "node:events";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

process.env.XREACHER_DIR = mkdtempSync(join(tmpdir(), "xr-web-"));
process.env.XR_NO_SENDER = "1";

/** anyfetch, mocked: each call answers with the next stdout (an Error = the program is missing). */
const answers: (string | Error)[] = [];
const calls: string[][] = [];
vi.mock("node:child_process", async (orig) => ({
  ...(await orig<typeof import("node:child_process")>()),
  spawn: (_bin: string, args: string[]) => {
    calls.push(args);
    const child: any = new EventEmitter();
    child.stdout = new EventEmitter();
    const a = answers.shift() ?? "";
    setTimeout(() => {
      if (a instanceof Error) return child.emit("error", a);
      child.stdout.emit("data", a);
      child.emit("close", a.includes('"error"') ? 1 : 0);
    });
    return child;
  },
}));

const { webSearch, webFetch, anyfetchBin, SEARCH_BLOCKED } = await import("../src/free/web.js");

const ddg = '<div class="result results_links"><a class="result__a" href="https://ddg.example/">D</a><a class="result__snippet">s</a></div>';
const page = (html: string, status = 200) => (async () => new Response(html, { status, headers: { "content-type": "text/html" } })) as any;
const refused = page("blocked", 403);

beforeEach(() => {
  process.env.ANYFETCH_BIN = "/fake/anyfetch";
  answers.length = 0;
  calls.length = 0;
});

describe("web search and fetch with anyfetch", () => {
  it("finds the binary of the installed package, and can be turned off", () => {
    expect(anyfetchBin()).toBe("/fake/anyfetch");
    process.env.ANYFETCH_BIN = "off";
    expect(anyfetchBin()).toBe("");
    delete process.env.ANYFETCH_BIN;
    // On a supported platform with the optional package installed, it resolves; else "".
    const bin = anyfetchBin();
    expect(bin === "" || /anyfetch(\.exe)?$/.test(bin)).toBe(true);
  });

  it("searches with anyfetch before DuckDuckGo", async () => {
    answers.push(JSON.stringify({ results: [{ title: "Acme", url: "https://acme.com", snippet: "widgets" }, { title: "no url" }] }));
    expect(await webSearch('"acme" site:acme.com', 5, refused)).toEqual([{ title: "Acme", url: "https://acme.com", snippet: "widgets" }]);
    expect(calls[0]).toEqual(["search", "--", '"acme" site:acme.com']);
  });

  it("falls back to DuckDuckGo when anyfetch is refused or missing", async () => {
    answers.push(JSON.stringify({ error: { code: "rate_limited", message: "slow down" } }));
    expect((await webSearch("acme", 5, page(ddg)))[0].url).toBe("https://ddg.example/");
    answers.push(Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" }));
    expect((await webSearch("acme", 5, page(ddg)))[0].url).toBe("https://ddg.example/");
    process.env.ANYFETCH_BIN = "off";
    expect((await webSearch("acme", 5, page(ddg)))[0].url).toBe("https://ddg.example/");
  });

  it("says search is blocked from this IP when everything refuses, and keeps a real empty answer", async () => {
    answers.push(JSON.stringify({ error: { code: "challenge_required" } }));
    await expect(webSearch("acme", 5, refused)).rejects.toThrow(SEARCH_BLOCKED);
    expect(SEARCH_BLOCKED).toContain("not an empty market");
    answers.push(JSON.stringify({ results: [] }));
    expect(await webSearch("acme", 5, refused)).toEqual([]);
  });

  it("reads a page with anyfetch, and with a plain fetch when anyfetch can't", async () => {
    answers.push(JSON.stringify({ title: "Acme", content: "We make widgets.", url: "https://acme.com/" }));
    expect(await webFetch("https://acme.com", page("<p>plain</p>"))).toBe("# Acme\n\nWe make widgets.");
    expect(calls[0].slice(0, 2)).toEqual(["fetch", "https://acme.com"]);
    answers.push(JSON.stringify({ error: { code: "http_error", status: 403 } }));
    expect(await webFetch("https://acme.com", page("<p>plain</p>"))).toBe("plain");
    answers.push("not json");
    expect(await webFetch("https://acme.com", page("<p>plain</p>"))).toBe("plain");
  });
});
