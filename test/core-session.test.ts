import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * What goes to the provider, with the network stubbed: Opus gets Anthropic's
 * 5-minute cache by default and the 1-hour one with PI_CACHE_RETENTION=long;
 * DeepSeek on OpenRouter keeps its request as it was.
 */

const sent: { url: string; body: any }[] = [];

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  sent.length = 0;
});

async function firstRequest(
  provider: "anthropic" | "openrouter",
  id: string,
  ignore?: string[]
) {
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  vi.stubEnv("OPENROUTER_API_KEY", "test-key");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: any, init: any) => {
      sent.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify({ error: { message: "stubbed" } }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    })
  );
  const { catalogModel, createSession, toPiTool } = await import("../src/core/session.js");
  const model = await catalogModel(provider, id, { zdr: true, ignore });
  expect(model).toBeTruthy();
  const s = await createSession({
    model: model!,
    thinkingLevel: "low",
    tools: [
      toPiTool({
        name: "get_stats",
        label: "stats",
        description: "Stats",
        parameters: { type: "object", properties: {} },
        run: async () => ({ text: "{}" }),
      }),
    ],
    extensions: [
      (api: any) =>
        api.on("before_agent_start", async () => ({
          systemPrompt: "You are Pilot (test).",
        })),
    ],
  });
  s.agent.toolExecution = "sequential";
  await s.prompt("hi", { expandPromptTemplates: false }).catch(() => undefined);
  s.dispose();
  expect(sent.length).toBeGreaterThan(0);
  return sent[0].body;
}

describe("the prompt cache", () => {
  it("is the 5-minute one for Opus by default", async () => {
    const body = await firstRequest("anthropic", "claude-opus-5-5");
    expect(body.system.at(-1).cache_control).toEqual({ type: "ephemeral" });
    expect(JSON.stringify(body)).not.toContain('"ttl":"1h"');
  });

  it("is the 1-hour one for Opus with PI_CACHE_RETENTION=long: system prompt, tools and transcript", async () => {
    vi.stubEnv("PI_CACHE_RETENTION", "long");
    const body = await firstRequest("anthropic", "claude-opus-5-5");
    const hour = { type: "ephemeral", ttl: "1h" };
    expect(body.system.at(-1).cache_control).toEqual(hour);
    // The last real tool (Pi adds a deferred placeholder after it).
    expect(
      body.tools.find((t: any) => t.name === "get_stats").cache_control
    ).toEqual(hour);
    expect(JSON.stringify(body.messages)).toContain('"ttl":"1h"');
  });

  it("leaves DeepSeek's request as it was, even with long retention", async () => {
    vi.stubEnv("PI_CACHE_RETENTION", "long");
    const body = await firstRequest(
      "openrouter",
      "deepseek/deepseek-v4.1-flash-1017"
    );
    expect(body.prompt_cache_retention).toBeUndefined();
    expect(body.prompt_cache_key).toBeUndefined();
    expect(body.provider).toMatchObject({ zdr: true });
  });

  it("keeps an OpenRouter model off the upstreams it is told to ignore", async () => {
    const body = await firstRequest(
      "openrouter",
      "deepseek/deepseek-v4.1-flash-1017",
      ["SomeUpstream"]
    );
    expect(body.provider.ignore).toEqual(["SomeUpstream"]);
  });

  it("sends no ignore list when none is given", async () => {
    const body = await firstRequest(
      "openrouter",
      "deepseek/deepseek-v4.1-flash-1017"
    );
    expect(body.provider.ignore).toBeUndefined();
  });
});

describe("deferred tools", () => {
  it("declares only load_tools for them, and a load declares the tool from the next request", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: any, init: any) => {
        sent.push({ url: String(url), body: JSON.parse(String(init?.body)) });
        return new Response(JSON.stringify({ error: { message: "stubbed" } }), {
          status: 400,
          headers: { "content-type": "application/json" },
        });
      })
    );
    const { catalogModel, createSession, toPiTool, LOAD_TOOLS } = await import("../src/core/session.js");
    const tool = (name: string, deferred?: boolean) =>
      toPiTool({
        name,
        label: name,
        description: name,
        parameters: { type: "object", properties: {} },
        deferred,
        run: async () => ({ text: "{}" }),
      });
    const s = await createSession({
      model: (await catalogModel("anthropic", "claude-opus-5-5"))!,
      thinkingLevel: "low",
      tools: [tool("get_stats"), tool("rare_tool", true)],
    });
    expect(s.getActiveToolNames().sort()).toEqual(["get_stats", LOAD_TOOLS]);
    await s
      .prompt("hi", { expandPromptTemplates: false })
      .catch(() => undefined);
    const names = (b: any) =>
      JSON.stringify(b).match(/rare_tool/g)?.length ?? 0;
    expect(sent[0].body.tools.map((t: any) => t.name)).toContain(LOAD_TOOLS);
    expect(names(sent[0].body)).toBe(0);

    const out: any = await s
      .getToolDefinition(LOAD_TOOLS)!
      .execute(
        "c1",
        { names: ["rare_tool", "nope"] } as any,
        undefined,
        undefined,
        {} as any
      );
    expect(out.content[0].text).toContain("Loaded rare_tool");
    expect(out.content[0].text).toContain("No tool named nope");
    expect(s.getActiveToolNames()).toContain("rare_tool");
    await s
      .prompt("again", { expandPromptTemplates: false })
      .catch(() => undefined);
    expect(names(sent.at(-1)!.body)).toBeGreaterThan(0);

    // The next turn's session, rebuilt from the stored entries, keeps it loaded.
    const next = await createSession({
      model: (await catalogModel("anthropic", "claude-opus-5-5"))!,
      thinkingLevel: "low",
      entries: s.sessionManager.getEntries() as any,
      tools: [tool("get_stats"), tool("rare_tool", true)],
    });
    expect(next.getActiveToolNames()).toContain("rare_tool");
    next.dispose();
    s.dispose();
  });
});

describe("a workspace's own model", () => {
  /** Stands in for the workspace's proxy (egress.test.ts shows everything goes through it). */
  const viaProxy = (async () =>
    new Response("{}", { status: 400 })) as unknown as typeof fetch;

  it("gets a runtime of its own that holds only its key, and nothing for a model Pi doesn't know", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "our-key");
    const { ownRuntime, modelRuntime } = await import("../src/core/session.js");
    const own = await ownRuntime({
      provider: "anthropic",
      model: "claude-haiku-4-5",
      apiKey: "their-key",
      fetch: viaProxy,
    });
    expect(own!.model).toMatchObject({
      provider: "anthropic",
      id: "claude-haiku-4-5",
    });
    expect(own!.runtime).not.toBe(await modelRuntime());
    expect((await own!.runtime.getAuth("anthropic"))?.auth.apiKey).toBe(
      "their-key"
    );
    expect(
      await ownRuntime({
        provider: "anthropic",
        model: "no-such",
        apiKey: "k",
        fetch: viaProxy,
      })
    ).toBeNull();
  });

  it("runs on a sign-in's tokens from the store it is given, and not without them", async () => {
    vi.stubEnv("XAI_API_KEY", "our-key");
    const { ownRuntime, signInProviders } = await import("../src/core/session.js");
    const ai: any = await import("@earendil-works/pi-ai");
    const store = new ai.InMemoryCredentialStore();
    expect(
      await ownRuntime({
        provider: "xai",
        model: "grok-4.7",
        credentials: store,
        fetch: viaProxy,
      })
    ).toBeNull();
    await store.modify("xai", async () => ({
      type: "oauth",
      access: "their-token",
      refresh: "r",
      expires: Date.now() + 3_600_000,
    }));
    const own = await ownRuntime({
      provider: "xai",
      model: "grok-4.7",
      credentials: store,
      fetch: viaProxy,
    });
    expect((await own!.runtime.getAuth("xai"))?.auth.apiKey).toBe(
      "their-token"
    );
    expect(
      (await signInProviders(["openai", "xai", "nope"])).map((p) => p.name)
    ).toEqual(["Sign in with ChatGPT", "Sign in with SuperGrok or X Premium"]);
  });

  it("calls a custom address with their key through the fetch it was given, and compacts inside the model's window", async () => {
    const seen: { url: string; auth: string | null; body: any }[] = [];
    const viaProxy = vi.fn(async (url: any, init: any) => {
      seen.push({
        url: String(url),
        auth: new Headers(init?.headers).get("authorization"),
        body: JSON.parse(String(init?.body)),
      });
      return new Response(JSON.stringify({ error: { message: "stubbed" } }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    });
    // The process's own fetch: nothing of an own model may use it.
    const ownIp = vi.fn(async () => {
      throw new Error("our own IP");
    });
    vi.stubGlobal("fetch", ownIp);
    const { ownRuntime, createSession } = await import("../src/core/session.js");
    const own = await ownRuntime({
      provider: "custom",
      model: "my-model",
      apiKey: "their-key",
      baseUrl: "https://llm.example.com/v1",
      fetch: viaProxy as any,
    });
    expect(own!.model).toMatchObject({
      provider: "custom",
      contextWindow: 128_000,
    });
    const s = await createSession({
      model: own!.model,
      runtime: own!.runtime,
      thinkingLevel: "medium",
      tools: [],
    });
    // No reasoning on this model: the level falls to off by itself.
    expect(s.thinkingLevel).toBe("off");
    expect((s as any).settingsManager.getCompactionSettings()).toMatchObject({
      reserveTokens: 32_000,
      keepRecentTokens: 24_000,
    });
    await s.prompt("hi", { expandPromptTemplates: false });
    s.dispose();
    expect(seen[0]).toMatchObject({
      url: "https://llm.example.com/v1/chat/completions",
      auth: "Bearer their-key",
    });
    expect(seen[0].body).toMatchObject({ model: "my-model" });
    expect(seen[0].body.store).toBeUndefined();
    expect(ownIp).not.toHaveBeenCalled();
  });
});
