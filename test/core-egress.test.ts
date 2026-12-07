import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A workspace's own model never goes out from the host's own address. Here the real
 * Pi adapters and sign-in helpers run with every direct way out rigged to
 * throw (the global fetch, raw sockets, http(s) requests, WebSocket): a
 * request counts only if it arrived at the fetch the runtime was given.
 */

const direct: string[] = [];
const viaProxy: { url: string; auth: string | null }[] = [];

/** The proxy's side: records the request and answers 400, which ends the call. */
const proxy = vi.fn(async (input: any, init?: any) => {
  viaProxy.push({
    url: String(input instanceof Request ? input.url : input),
    auth: new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined)
    ).get("authorization"),
  });
  return new Response(JSON.stringify({ error: { message: "stubbed" } }), {
    status: 400,
    headers: { "content-type": "application/json" },
  });
}) as unknown as typeof fetch;

const trip = (what: string) => () => {
  direct.push(what);
  throw new Error(`direct ${what}`);
};

beforeEach(() => {
  direct.length = 0;
  viaProxy.length = 0;
  (proxy as any).mockClear();
  vi.stubGlobal("fetch", vi.fn(trip("fetch")));
  vi.stubGlobal(
    "WebSocket",
    class {
      constructor() {
        trip("WebSocket")();
      }
    }
  );
  vi.spyOn(net, "connect").mockImplementation(trip("net.connect") as any);
  vi.spyOn(net, "createConnection").mockImplementation(
    trip("net.createConnection") as any
  );
  vi.spyOn(tls, "connect").mockImplementation(trip("tls.connect") as any);
  vi.spyOn(http, "request").mockImplementation(trip("http.request") as any);
  vi.spyOn(https, "request").mockImplementation(trip("https.request") as any);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** One turn on `own`, to its first provider answer. */
async function ask(own: any) {
  const { createSession } = await import("../src/core/session.js");
  const s = await createSession({
    model: own.model,
    runtime: own.runtime,
    thinkingLevel: "off",
    tools: [],
  });
  await s.prompt("hi", { expandPromptTemplates: false });
  const last: any = [...s.messages]
    .reverse()
    .find((m: any) => m.role === "assistant");
  s.dispose();
  return last;
}

describe("an own model without a proxy", () => {
  it("can't be built, and its sign-in can't be started", async () => {
    const { ownRuntime, signIn, NO_PROXY } = await import("../src/core/session.js");
    await expect(
      ownRuntime({
        provider: "anthropic",
        model: "claude-haiku-4-5",
        apiKey: "their-key",
      } as any)
    ).rejects.toThrow(NO_PROXY);
    await expect(
      signIn(
        "xai",
        { prompt: async () => "", notify: () => {} } as any,
        {
          deviceId: "d",
          agentName: "a",
        } as any
      )
    ).rejects.toThrow(NO_PROXY);
    expect(direct).toEqual([]);
  });
});

describe("a model call on a key", () => {
  // One provider per request adapter the offered providers use.
  const byAdapter: [string, string][] = [
    ["anthropic-messages", "anthropic"],
    ["openai-completions", "deepseek"],
    ["openai-responses", "openai"],
    ["google-generative-ai", "google"],
    ["mistral-conversations", "mistral"],
    ["pi-messages", "radius"],
  ];

  it.each(byAdapter)(
    "%s goes out through the proxy fetch only",
    async (api, provider) => {
      const { ownRuntime, modelRuntime } = await import("../src/core/session.js");
      const model: any = (await modelRuntime())
        .getModels(provider)
        .find((m: any) => m.api === api);
      expect(model, `${provider} has a ${api} model`).toBeTruthy();
      const own = await ownRuntime({
        provider,
        model: model.id,
        apiKey: "their-key",
        fetch: proxy,
      });
      expect(own).toBeTruthy();
      const last = await ask(own);
      expect(direct, last?.errorMessage).toEqual([]);
      expect(viaProxy.length, last?.errorMessage).toBeGreaterThan(0);
    }
  );

  it("a custom address goes out through the proxy fetch only", async () => {
    const { ownRuntime } = await import("../src/core/session.js");
    const own = await ownRuntime({
      provider: "custom",
      model: "my-model",
      apiKey: "their-key",
      baseUrl: "https://llm.example.com/v1",
      fetch: proxy,
    });
    const last = await ask(own);
    expect(direct, last?.errorMessage).toEqual([]);
    expect(viaProxy[0]).toMatchObject({
      url: "https://llm.example.com/v1/chat/completions",
      auth: "Bearer their-key",
    });
  });
});

describe("the tripwire itself", () => {
  it("fires for a call that is not an own model's (our own runtime, our own key)", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "our-key");
    const { catalogModel, modelRuntime } = await import("../src/core/session.js");
    const runtime = await modelRuntime();
    await runtime.setRuntimeApiKey("anthropic", "our-key");
    const model = await catalogModel("anthropic", "claude-haiku-4-5");
    const last = await ask({ model, runtime: undefined });
    expect(direct).toContain("fetch");
    expect(viaProxy).toEqual([]);
    expect(last?.stopReason).toBe("error");
  }, 20_000); // Pi retries the failed call with a backoff first.
});

/** A store holding one sign-in's tokens, as a host hands it over. */
async function tokens(provider: string, credential: Record<string, unknown>) {
  const ai: any = await import("@earendil-works/pi-ai");
  const store = new ai.InMemoryCredentialStore();
  await store.modify(provider, async () => ({ type: "oauth", ...credential }));
  return store;
}

describe("a model call on a sign-in", () => {
  it("Codex goes out through the proxy fetch only: no WebSocket", async () => {
    const { ownRuntime, modelRuntime } = await import("../src/core/session.js");
    const model: any = (await modelRuntime()).getModels("openai-codex")[0];
    // A token shaped like ChatGPT's: the adapter reads the account id out of it.
    const jwt = [
      "e30",
      Buffer.from(
        JSON.stringify({
          "https://api.openai.com/auth": { chatgpt_account_id: "acct_1" },
        })
      ).toString("base64url"),
      "sig",
    ].join(".");
    const own = await ownRuntime({
      provider: "openai-codex",
      model: model.id,
      credentials: await tokens("openai-codex", {
        access: jwt,
        refresh: "r",
        expires: Date.now() + 3_600_000,
        accountId: "acct_1",
      }),
      fetch: proxy,
    });
    expect(own).toBeTruthy();
    const last = await ask(own);
    expect(direct, last?.errorMessage).toEqual([]);
    expect(viaProxy.length, last?.errorMessage).toBeGreaterThan(0);
    expect(viaProxy[0].url).toContain("chatgpt.com/backend-api");
  });

  it("refreshes an expired token through the proxy fetch too", async () => {
    const { ownRuntime } = await import("../src/core/session.js");
    const own = await ownRuntime({
      provider: "xai",
      model: "grok-4.7",
      credentials: await tokens("xai", {
        access: "old",
        refresh: "their-refresh",
        expires: Date.now() - 60_000,
      }),
      fetch: proxy,
    });
    const last = own && (await ask(own));
    expect(direct, last?.errorMessage).toEqual([]);
    expect(viaProxy.map((r) => new URL(r.url).host)).toContain("auth.x.ai");
  });
});

describe("what else an own model does", () => {
  it("refreshes a ChatGPT sign-in through the proxy fetch", async () => {
    const { ownRuntime } = await import("../src/core/session.js");
    const own = await ownRuntime({
      provider: "openai",
      model: "gpt-5",
      credentials: await tokens("openai", {
        access: "old",
        refresh: "their-refresh",
        expires: 1,
        clientId: "client-1",
        scopes: ["chatgpt.tokens.use.direct"],
      }),
      fetch: proxy,
    });
    const last = own && (await ask(own));
    expect(direct, last?.errorMessage).toEqual([]);
    expect(viaProxy.map((r) => new URL(r.url).host)).toContain(
      "auth.openai.com"
    );
  });

  it("refreshes a token that runs out in the middle of a turn through the proxy fetch", async () => {
    const { ownRuntime } = await import("../src/core/session.js");
    const store = await tokens("xai", {
      access: "fresh",
      refresh: "their-refresh",
      expires: Date.now() + 3_600_000,
    });
    const own = await ownRuntime({
      provider: "xai",
      model: "grok-4.7",
      credentials: store,
      fetch: proxy,
    });
    expect(viaProxy).toEqual([]);
    // Built with a good token; it has run out by the time the model is asked.
    await store.modify("xai", async (c: any) => ({ ...c, expires: 1 }));
    const last = await ask(own);
    expect(direct, last?.errorMessage).toEqual([]);
    expect(viaProxy.map((r) => new URL(r.url).host)).toContain("auth.x.ai");
  });

  it.each([
    ["xai", "x.ai"],
    ["kimi-coding", "kimi.com"],
    ["openai-codex", "openai.com"],
  ])(
    "starts the %s sign-in through the proxy fetch",
    async (provider, site) => {
      const { signIn } = await import("../src/core/session.js");
      const stop = new AbortController();
      const shown: string[] = [];
      const login = signIn(
        provider,
        {
          signal: stop.signal,
          notify: (e: any) => shown.push(e.type),
          // Pi's choice of ways: the one with no browser on this machine.
          prompt: async (p: any) =>
            p.type === "select"
              ? (
                  p.options.find((o: any) =>
                    /device|headless/i.test(o.label)
                  ) ?? p.options[0]
                ).id
              : "",
        } as any,
        { deviceId: "d", agentName: "Xreacher Pilot", fetch: proxy }
      ).catch((error: any) => String(error?.message));
      await login;
      stop.abort();
      expect(direct).toEqual([]);
      expect(viaProxy.length).toBeGreaterThan(0);
      expect(viaProxy.every((r) => new URL(r.url).host.endsWith(site))).toBe(
        true
      );
    }
  );

  it("leaves a tool's own request alone: only the model's calls take the proxy", async () => {
    const { ownRuntime, createSession, toPiTool } = await import("../src/core/session.js");
    // The model answers through the proxy fetch: first a tool call, then words.
    let turn = 0;
    const scripted = (async (input: any) => {
      viaProxy.push({ url: String(input), auth: null });
      const base = {
        id: "c",
        object: "chat.completion.chunk",
        created: 1,
        model: "m",
      };
      const chunks =
        turn++ === 0
          ? [
              {
                ...base,
                choices: [
                  {
                    index: 0,
                    delta: {
                      role: "assistant",
                      tool_calls: [
                        {
                          index: 0,
                          id: "t1",
                          type: "function",
                          function: { name: "look", arguments: "{}" },
                        },
                      ],
                    },
                    finish_reason: null,
                  },
                ],
              },
              {
                ...base,
                choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
              },
            ]
          : [
              {
                ...base,
                choices: [
                  {
                    index: 0,
                    delta: { role: "assistant", content: "done" },
                    finish_reason: null,
                  },
                ],
              },
              {
                ...base,
                choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
              },
            ];
      return new Response(
        chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") +
          "data: [DONE]\n\n",
        { status: 200, headers: { "content-type": "text/event-stream" } }
      );
    }) as unknown as typeof fetch;
    const own = await ownRuntime({
      provider: "custom",
      model: "m",
      apiKey: "k",
      baseUrl: "https://llm.example.com/v1",
      fetch: scripted,
    });
    let toolRan = 0;
    const s = await createSession({
      model: own!.model,
      runtime: own!.runtime,
      thinkingLevel: "off",
      tools: [
        toPiTool({
          name: "look",
          label: "look",
          description: "look",
          parameters: { type: "object", properties: {} },
          run: async () => {
            toolRan += 1;
            // A tool calling out (our own API, the web) uses the process's own
            // fetch, here the tripwire, and never the user's proxy.
            try {
              await globalThis.fetch("https://internal.example/x");
            } catch {
              /* the tripwire: counted in `direct` */
            }
            return { text: "ok" };
          },
        }),
      ],
    });
    await s.prompt("go", { expandPromptTemplates: false });
    s.dispose();
    expect(toolRan).toBe(1);
    // The one request that did not take the proxy is the tool's.
    expect(direct).toEqual(["fetch"]);
    expect(viaProxy.map((r) => r.url)).toEqual([
      "https://llm.example.com/v1/chat/completions",
      "https://llm.example.com/v1/chat/completions",
    ]);
  });
});
