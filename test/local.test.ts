import { describe, expect, it } from "vitest";

import { aliasmode } from "../src/bridge/aliasmode.js";
import { isGpt, pageText, webFetch } from "../src/cli/local.js";

describe("web fetch", () => {
  it("turns a page into text", () => {
    expect(pageText("<html><script>x()</script><style>a{}</style><h1>Hi &amp; bye</h1><p>one\n two</p></html>", "text/html")).toBe("Hi & bye one two");
    expect(pageText('{"a":1}', "application/json")).toBe('{"a":1}');
  });

  it("fetches http(s) only", async () => {
    await expect(webFetch("file:///etc/passwd")).rejects.toThrow("http");
    const f = (async () => new Response("<p>ok</p>", { headers: { "content-type": "text/html" } })) as any;
    expect(await webFetch("https://example.com", f)).toBe("ok");
  });
});

describe("no GPT", () => {
  it("knows GPT models on any provider", () => {
    for (const [provider, id] of [["openai", "gpt-6.2-sol"], ["azure", "x"], ["openai-codex", "codex"], ["github-copilot", "gpt-6.1-sol"], ["openrouter", "openai/gpt-5"], ["groq", "openai/gpt-oss-120b"], ["cerebras", "gpt-oss-120b"], ["openrouter", "openai/o3-mini"]])
      expect(isGpt({ provider, id }), id).toBe(true);
    for (const [provider, id] of [["anthropic", "claude-opus-5-5"], ["openrouter", "moonshotai/kimi-k2.7-code"], ["github-copilot", "claude-sonnet-5"], ["deepseek", "deepseek-v4-pro"]])
      expect(isGpt({ provider, id }), id).toBe(false);
  });
});

describe("AliasMode", () => {
  const api = (routes: Record<string, unknown>) => {
    const seen: string[] = [];
    const f = (async (url: string) => {
      seen.push(url);
      const path = url.replace("http://127.0.0.1:50400", "");
      return new Response(JSON.stringify(routes[path.split("?")[0]] ?? { code: -1, msg: "no route" }));
    }) as any;
    return { f, seen };
  };

  it("lists profiles, filtered by name", async () => {
    const { f, seen } = api({
      "/api/v1/user/list": { code: 0, data: { list: [{ user_id: "k1", name: "Sales X 1", group_id: "g", serial_number: "7" }, { user_id: "k2", name: "Other" }] } },
    });
    const out = JSON.parse(await aliasmode({ op: "list_profiles", search: "sales" }, f));
    expect(seen).toEqual(["http://127.0.0.1:50400/api/v1/user/list?page=1&page_size=100"]);
    expect(out).toEqual({ profiles: [{ profileId: "k1", name: "Sales X 1", group: "g", number: "7" }], count: 1 });
  });

  it("opens a profile", async () => {
    const { f, seen } = api({ "/api/v1/browser/start": { code: 0, data: { ws: { puppeteer: "ws://x" } } } });
    expect(JSON.parse(await aliasmode({ op: "open_profile", profileId: "k1" }, f))).toEqual({ opened: "k1" });
    expect(seen).toEqual(["http://127.0.0.1:50400/api/v1/browser/start?user_id=k1"]);
  });

  it("says when AliasMode is not running or refuses", async () => {
    const down = (async () => Promise.reject(new Error("ECONNREFUSED"))) as any;
    await expect(aliasmode({ op: "list_profiles" }, down)).rejects.toThrow("isn't running");
    const { f } = api({ "/api/v1/browser/start": { code: -1, msg: "profile not found" } });
    await expect(aliasmode({ op: "open_profile", profileId: "zz" }, f)).rejects.toThrow("profile not found");
    await expect(aliasmode({ op: "open_profile" }, f)).rejects.toThrow("profileId");
  });
});

describe("logged out", () => {
  it("answers lead, enrichment and sending tools with the way to an account", async () => {
    const { localExtension, NEEDS_ACCOUNT } = await import("../src/cli/local.js");
    const tools = new Map<string, any>();
    localExtension()({ registerTool: (t: any) => tools.set(t.name, t), on: () => {} } as any);
    expect([...tools.keys()]).toEqual(["web_fetch", "find_leads", "enrich_leads", "send_messages"]);
    for (const name of ["find_leads", "enrich_leads", "send_messages"]) {
      const out = await tools.get(name).execute("c1", {});
      expect(out.content[0].text).toBe(NEEDS_ACCOUNT);
    }
    expect(NEEDS_ACCOUNT).toContain("xr login");
  });
});
