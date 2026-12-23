import { describe, expect, it } from "vitest";

import { aliasmode } from "../src/bridge/aliasmode.js";
import { pageText, webFetch } from "../src/cli/local.js";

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
  it("has the free toolkit, and the lead databases say how to get an account", async () => {
    process.env.XR_NO_SENDER = "1";
    const { localExtension } = await import("../src/cli/local.js");
    const { NEEDS_ACCOUNT } = await import("../src/free/account.js");
    const tools = new Map<string, any>();
    localExtension()({ registerTool: (t: any) => tools.set(t.name, t), on: () => {} } as any);
    for (const name of ["web_fetch", "web_search", "find_companies", "queue_emails", "check_replies", "book_call", "browser"]) expect(tools.has(name), name).toBe(true);
    const out = await tools.get("xreacher_lead_database").execute("c1", {});
    expect(out.content[0].text).toBe(NEEDS_ACCOUNT);
    expect(NEEDS_ACCOUNT).toContain("xr login");
  });

  it("sends xr try's message once a model is picked, and only once", async () => {
    const { localExtension } = await import("../src/cli/local.js");
    const on = new Map<string, any>();
    const sent: string[] = [];
    localExtension("Find my first leads for acme.com")({ registerTool: () => {}, on: (e: string, f: any) => on.set(e, f), sendUserMessage: (m: string) => sent.push(m) } as any);
    const ctx = { mode: "print", cwd: "/", ui: {} };
    await on.get("model_select")({ model: { id: "unknown", provider: "x" } }, ctx);
    expect(sent).toEqual([]);
    await on.get("model_select")({ model: { id: "claude-x", provider: "anthropic" } }, ctx);
    await on.get("model_select")({ model: { id: "claude-y", provider: "anthropic" } }, ctx);
    expect(sent).toEqual(["Find my first leads for acme.com"]);
  });
});
