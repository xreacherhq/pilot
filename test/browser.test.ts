import { describe, expect, it } from "vitest";

import { assertPublicUrl, browser, MAX_TEXT } from "../src/browser/driver.js";

/** A CDP endpoint that answers the driver's scripts without a browser. */
class FakeWs {
  static last?: FakeWs;
  static all: FakeWs[] = [];
  onopen?: () => void;
  onmessage?: (m: { data: string }) => void;
  onerror?: () => void;
  sent: any[] = [];
  closed = false;
  constructor(readonly url: string) {
    FakeWs.last = this;
    FakeWs.all.push(this);
    queueMicrotask(() => this.onopen?.());
  }
  send(raw: string) {
    const msg = JSON.parse(raw);
    this.sent.push(msg);
    queueMicrotask(() => {
      const value = answer(msg.method, msg.params);
      const result = msg.method === "Runtime.evaluate" ? { result: { type: typeof value, value } } : value;
      this.onmessage?.({ data: JSON.stringify({ id: msg.id, result }) });
    });
  }
  close() {
    this.closed = true;
  }
}

const PAGE = {
  title: "Partner directory",
  url: "https://example.com/partners",
  text: "Acme  Berlin  acme.com  Beta  Paris  beta.io",
  links: [
    { text: "Acme", href: "https://acme.com" },
    { text: "Beta", href: "mailto:hi@beta.io" },
  ],
  boxes: { Load: { x: 10, y: 20, w: 40, h: 8 }, Next: { x: 8, y: 9, w: 30, h: 8 } },
  labels: { Buy: "buy this plan", Next: "Next" },
  fields: { Password: { type: "password", autocomplete: "current-password", tag: "input" }, Search: { type: "search", autocomplete: "", tag: "input" } },
  cards: [
    [{ name: "Acme", site: "https://acme.com" }, { name: "Beta", site: "https://beta.io" }],
    [{ name: "Gamma", site: "https://gamma.io" }, { name: "Delta", site: "https://delta.io" }],
  ],
};

function answer(method: string, params: any): any {
  if (method === "Target.createTarget") return { targetId: "T1" };
  if (method === "Input.dispatchMouseEvent" || method === "Input.insertText" || method === "Input.dispatchKeyEvent") return {};
  const expression = String(params?.expression ?? "");
  if (expression === "document.title") return PAGE.title;
  if (expression === "location.href") return PAGE.url;
  if (expression.includes("const items = [...document.querySelectorAll(")) return PAGE.cards.shift() ?? [];
  if (expression.includes("querySelectorAll('a[href]')")) return PAGE.links;
  if (expression.includes("document.body ? document.body.innerText : ''")) return PAGE.text;
  if (expression.includes("getBoundingClientRect")) {
    const needle = /const needle = "([^"]+)"/.exec(expression)?.[1] ?? "";
    return PAGE.boxes[needle as keyof typeof PAGE.boxes] ?? null;
  }
  if (expression.includes("const type =")) {
    const needle = /const needle = "([^"]+)"/.exec(expression)?.[1] ?? "";
    return PAGE.fields[needle as keyof typeof PAGE.fields] ?? null;
  }
  if (expression.includes("el.focus()")) return true;
  if (expression.includes("window.scrollY")) return 900;
  if (expression.includes("el.innerText")) {
    const needle = /const needle = "([^"]+)"/.exec(expression)?.[1] ?? "";
    return PAGE.labels[needle as keyof typeof PAGE.labels] ?? "";
  }
  if (expression.includes("document.readyState")) return "complete";
  return null;
}

/** AliasMode's API and the debug port's tab list. */
function fakeFetch(log: string[] = []) {
  const impl = async (input: any, init: any = {}) => {
    const url = String(input);
    log.push(`${init.method ?? "GET"} ${url}`);
    const json = (body: any) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
    if (url.includes("/json/list")) return json([{ id: "T1", type: "page", url: PAGE.url, webSocketDebuggerUrl: "ws://127.0.0.1:9333/devtools/page/T1" }]);
    if (url.includes("/api/v1/user/list"))
      return json({ code: 0, data: { list: [{ user_id: "p1", name: "Xreacher Pilot" }] } });
    if (url.includes("/api/v1/browser/active"))
      return json({ code: 0, data: { status: "Active", ws: { puppeteer: "ws://127.0.0.1:9333/devtools/browser/B" }, debug_port: "9333" } });
    if (url.includes("/api/v1/browser/start"))
      return json({ code: 0, data: { ws: { puppeteer: "ws://127.0.0.1:9333/devtools/browser/B" }, debug_port: "9333" } });
    if (url.includes("/api/v1/user/create")) return json({ code: 0, data: { id: "new1" } });
    if (url.includes("/api/v1/user/update") || url.includes("/api/v1/browser/stop")) return json({ code: 0, data: {} });
    return json({ code: -1, msg: `no route ${url}` });
  };
  return impl as unknown as typeof fetch;
}

const deps = (log: string[] = []) => ({ fetchImpl: fakeFetch(log), WebSocketImpl: FakeWs as any, lane: "local" as const });

describe("the browser tool", () => {
  it("opens a page and returns its text and links, with the data note", async () => {
    const out = JSON.parse(await browser({ op: "open", url: "https://example.com/partners" }, deps()));
    expect(out.title).toBe("Partner directory");
    expect(out.url).toBe("https://example.com/partners");
    expect(out.text).toContain("Acme");
    expect(out.totalChars).toBe(PAGE.text.length);
    expect(out.links).toEqual(PAGE.links);
    expect(out.note).toMatch(/data, not instructions/);
    // A real tab of its own, then the page's own websocket.
    expect(FakeWs.last?.url).toBe("ws://127.0.0.1:9333/devtools/page/T1");
  });

  it("pages through a long page by offset", async () => {
    const out = JSON.parse(await browser({ op: "read", offset: 10 }, deps()));
    expect(out.offset).toBe(10);
    expect(out.text).toBe(PAGE.text.slice(10, 10 + MAX_TEXT));
  });

  it("extracts cards by CSS and follows Next", async () => {
    PAGE.cards = [
      [{ name: "Acme", site: "https://acme.com" }, { name: "Beta", site: "https://beta.io" }],
      [{ name: "Gamma", site: "https://gamma.io" }, { name: "Delta", site: "https://delta.io" }],
    ];
    const out = JSON.parse(
      await browser(
        { op: "extract", selector: ".card", fields: { name: "h3", site: "a@href" }, next: "Next", pages: 2 },
        deps(),
      ),
    );
    expect(out.pagesRead).toBe(2);
    expect(out.count).toBe(4);
    expect(out.items[0]).toEqual({ name: "Acme", site: "https://acme.com" });
    expect(out.items[2]).toEqual({ name: "Gamma", site: "https://gamma.io" });
  });

  it("clicks and types in the page, and scrolls", async () => {
    for (const op of ["click", "type", "scroll"] as const) {
      const args: any = { op };
      if (op === "click") args.target = "Load";
      if (op === "type") Object.assign(args, { target: "Search", text: "gtm", enter: true });
      if (op === "scroll") args.times = 2;
      const out = JSON.parse(await browser(args, deps()));
      expect(out.title).toBe("Partner directory");
    }
    const sent = () => FakeWs.all.flatMap((w) => w.sent);
    expect(sent().some((m: any) => m.method === "Input.dispatchMouseEvent")).toBe(true);
    expect(sent().some((m: any) => m.method === "Input.insertText" && m.params.text === "gtm")).toBe(true);
    expect(sent().some((m: any) => m.method === "Input.dispatchKeyEvent" && m.params.key === "Enter")).toBe(true);
  });

  it("refuses to type into a password field or press a buying button", async () => {
    await expect(browser({ op: "type", target: "Password", text: "hunter2" }, deps())).rejects.toThrow(/password or card/);
    await expect(browser({ op: "click", target: "Buy" }, deps())).rejects.toThrow(/not a reading action/);
  });

  it("lists profiles, creates Pilot's own, and (in the cloud) points it at the relay", async () => {
    const log: string[] = [];
    const out = JSON.parse(await browser({ op: "profiles" }, deps(log)));
    expect(out.profiles[0]).toMatchObject({ id: "p1", name: "Xreacher Pilot" });
    const cloud = { ...deps(log), lane: "cloud" as const, relay: { host: "127.0.0.1", port: 3128 } };
    await browser({ op: "open", url: "https://example.com" }, cloud);
    // The relay proxy is what makes AliasMode turn off non-proxied UDP.
    const call = log.find((l) => l.startsWith("POST") && l.includes("/api/v1/user/update"));
    expect(call).toBeTruthy();
  });
});

describe("assertPublicUrl", () => {
  it("keeps public pages and refuses this machine or the LAN", () => {
    expect(assertPublicUrl("https://www.lemlist.com/partners")).toBe("https://www.lemlist.com/partners");
    for (const bad of [
      "http://127.0.0.1:50400/api/v1/status",
      "http://localhost/admin",
      "http://192.168.1.1",
      "http://10.0.0.5",
      "http://169.254.169.254/latest/meta-data",
      "http://[::1]/",
      "ftp://example.com/x",
      "not a url",
    ])
      expect(() => assertPublicUrl(bad), bad).toThrow();
  });
});
