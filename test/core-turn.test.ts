import { describe, expect, it, vi } from "vitest";

import { batchOf, toolGate } from "../src/core/gate.js";
import {
  customMessage,
  driveTurn,
  thoughtOnly,
  unfinishedResults,
  usageOf,
  wordsOnly,
  type DriveOptions,
} from "../src/core/turn.js";

/**
 * A stand-in for a Pi session: each run plays a script of steps through the
 * hook driveTurn puts on the agent, the way Pi calls it after every step.
 */
type Step = { tools?: string[]; error?: boolean; thought?: string };

function fakeSession(runs: Step[][]) {
  const messages: any[] = [];
  const log: string[] = [];
  const agent: any = {};
  const play = async () => {
    for (const step of runs.shift() ?? []) {
      messages.push({
        role: "assistant",
        stopReason: step.error ? "error" : step.tools ? "toolUse" : "stop",
        content: step.thought
          ? [
              { type: "thinking", thinking: step.thought },
              { type: "text", text: step.thought },
            ]
          : [{ type: "text", text: "ok" }],
      });
      const decision = await agent.finishTurn?.({
        toolResults: (step.tools ?? []).map((toolCallId) => ({ toolCallId })),
      });
      if (decision?.action === "end" || !step.tools) break;
    }
  };
  const session: any = {
    agent,
    messages,
    prompt: vi.fn(async (text: string, o: any) => {
      log.push(`prompt:${text}:${o?.expandPromptTemplates}`);
      await play();
    }),
    sendCustomMessage: vi.fn(async (m: any, o?: any) => {
      log.push(`custom:${m.customType}:${Boolean(o?.triggerTurn)}`);
      if (o?.triggerTurn) await play();
    }),
    setModel: vi.fn(async (m: any) => void log.push(`model:${m.id}`)),
    setThinkingLevel: vi.fn(),
    setActiveToolsByName: vi.fn((names: string[]) =>
      log.push(`tools:${names.length}`)
    ),
  };
  return { session, log };
}

const chain = [
  { model: { id: "big", provider: "a" } as any, level: "medium" as any },
  { model: { id: "fast", provider: "b" } as any, level: "high" as any },
  { model: { id: "last", provider: "b" } as any, level: "high" as any },
];
const base = (over: Partial<DriveOptions> = {}): DriveOptions => ({
  chain,
  start: { prompt: "hi" },
  maxSteps: 10,
  retry: () => customMessage("retry", "(carry on)"),
  ...over,
});

describe("driveTurn", () => {
  it("starts on the user's words and counts the steps", async () => {
    const { session, log } = fakeSession([[{ tools: ["a"] }, { tools: ["b"] }, {}]]);
    const r = await driveTurn(session, base());
    expect(log[0]).toBe("prompt:hi:false");
    expect(r).toEqual({ steps: 3, outOf: null, failed: null, at: 0 });
  });

  it("starts on a message of the host's, or only records it", async () => {
    const run = fakeSession([[{}]]);
    await driveTurn(run.session, base({ start: { message: customMessage("go", "x"), run: true } }));
    expect(run.log).toEqual(["custom:go:true"]);

    const kept = fakeSession([[{}]]);
    const r = await driveTurn(kept.session, base({ start: { message: customMessage("go", "x"), run: false } }));
    expect(kept.log).toEqual(["custom:go:false"]);
    expect(r.steps).toBe(0);

    const none = fakeSession([[{}]]);
    expect((await driveTurn(none.session, base({ start: null }))).steps).toBe(0);
    expect(none.log).toEqual([]);
  });

  it("ends out of steps at the cap, and as a restart when one is coming", async () => {
    const capped = fakeSession([[{ tools: ["a"] }, { tools: ["b"] }, { tools: ["c"] }, {}]]);
    const r = await driveTurn(capped.session, base({ maxSteps: 2 }));
    expect(r).toMatchObject({ steps: 2, outOf: "steps" });

    const soon = fakeSession([[{ tools: ["a"] }, { tools: ["b"] }, {}]]);
    const cut = await driveTurn(soon.session, base({ restarting: () => true }));
    expect(cut).toMatchObject({ steps: 1, outOf: "restart" });
  });

  it("stops between steps when told to, without calling it work left", async () => {
    const { session } = fakeSession([[{ tools: ["a"] }, { tools: ["b"] }, {}]]);
    const r = await driveTurn(session, base({ stop: () => true }));
    expect(r).toMatchObject({ steps: 1, outOf: null });
  });

  it("asks nothing after a step whose results already end the run", async () => {
    const { session } = fakeSession([[{ tools: ["held"] }, {}]]);
    const stop = vi.fn(() => true);
    const between = vi.fn();
    await driveTurn(session, base({ ends: (rs) => rs.every((r) => r.toolCallId === "held"), stop, between }));
    expect(stop).not.toHaveBeenCalled();
    expect(between).not.toHaveBeenCalled();
  });

  it("moves down the chain between steps, never back up", async () => {
    const { session, log } = fakeSession([[{ tools: ["a"] }, { tools: ["b"] }, { tools: ["c"] }, {}]]);
    const answers: ("end" | number | void)[] = [1, 0, "end"];
    const r = await driveTurn(session, base({ between: () => answers.shift() }));
    expect(log.filter((l) => l.startsWith("model:"))).toEqual(["model:fast"]);
    expect(r).toMatchObject({ steps: 3, at: 1, outOf: null });
  });

  it("hands a failed run to the next model, then the one after", async () => {
    const { session, log } = fakeSession([[{ error: true }], [{ error: true }], [{}]]);
    const r = await driveTurn(session, base());
    expect(log).toEqual([
      "prompt:hi:false",
      "model:fast",
      "custom:retry:true",
      "model:last",
      "custom:retry:true",
    ]);
    expect(r).toMatchObject({ failed: null, at: 2 });
  });

  it("treats an answer that is only the model's thinking as a failure", async () => {
    const thought = "x".repeat(250);
    const { session, log } = fakeSession([[{ thought }], [{}]]);
    await driveTurn(session, base());
    expect(log).toContain("model:fast");
  });

  it("returns the failure when no model is left, or the fallback says none", async () => {
    const out = fakeSession([[{ error: true }]]);
    const r = await driveTurn(out.session, base({ chain: chain.slice(0, 1) }));
    expect(r.failed?.stopReason).toBe("error");

    const none = fakeSession([[{ error: true }]]);
    const skipped = await driveTurn(none.session, base({ fallback: () => -1 }));
    expect(skipped.failed?.stopReason).toBe("error");
    expect(none.log).toEqual(["prompt:hi:false"]);
  });

  it("tries no other model once the caller stopped the run", async () => {
    const { session, log } = fakeSession([[{ error: true }], [{}]]);
    await driveTurn(session, base({ aborted: () => true }));
    expect(log).toEqual(["prompt:hi:false"]);
  });

  it("keeps the cap on a later run of the same session", async () => {
    const { session } = fakeSession([[{ tools: ["a"] }, {}], [{ tools: ["b"] }, { tools: ["c"] }, {}]]);
    await driveTurn(session, base({ maxSteps: 3 }));
    // Two steps are used; the next run's first step with results is the third.
    const before = session.messages.length;
    await session.sendCustomMessage(customMessage("more", "x"), { triggerTurn: true });
    expect(session.messages.length - before).toBe(1);
  });
});

describe("wordsOnly", () => {
  it("takes the tools away, then asks for one more answer", async () => {
    const { session, log } = fakeSession([[{}]]);
    await wordsOnly(session, customMessage("wrap", "say where things stand"));
    expect(log).toEqual(["tools:0", "custom:wrap:true"]);
  });
});

describe("thoughtOnly", () => {
  const msg = (text: string, thinking: string, extra: any[] = []) => ({
    content: [{ type: "thinking", thinking }, { type: "text", text }, ...extra],
  });
  it("is a long answer equal to the reasoning, with no tool call", () => {
    const long = "y".repeat(201);
    expect(thoughtOnly(msg(long, long))).toBe(true);
    expect(thoughtOnly(msg("Done.", "Done."))).toBe(false);
    expect(thoughtOnly(msg(long, "something else"))).toBe(false);
    expect(thoughtOnly(msg(long, long, [{ type: "toolCall", id: "1" }]))).toBe(false);
  });
});

describe("usageOf", () => {
  it("counts cached tokens as sent tokens", () => {
    expect(
      usageOf({ usage: { input: 10, cacheRead: 100, cacheWrite: 5, output: 7, cost: { total: 0.02 } } })
    ).toEqual({ promptTokens: 115, completionTokens: 7, cost: 0.02 });
    expect(usageOf({})).toEqual({ promptTokens: 0, completionTokens: 0, cost: 0 });
  });
});

describe("unfinishedResults", () => {
  const call = (id: string) => ({ type: "toolCall", id, name: `tool_${id}` });
  const entry = (message: any) => ({ type: "message", message }) as any;
  it("answers the calls a stopped process left open, but not held or finished ones", () => {
    const entries = [
      entry({ role: "user", content: "go" }),
      entry({ role: "assistant", content: [call("a"), call("b"), call("c")] }),
      entry({ role: "toolResult", toolCallId: "a" }),
    ];
    const made = unfinishedResults(entries, ["c"], "Not finished.");
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({
      role: "toolResult",
      toolCallId: "b",
      toolName: "tool_b",
      isError: true,
      content: [{ type: "text", text: "Not finished." }],
    });
  });
  it("makes nothing for a transcript with no open call", () => {
    expect(unfinishedResults([], [], "x")).toEqual([]);
    expect(
      unfinishedResults([entry({ role: "assistant", content: [{ type: "text", text: "hi" }] })], [], "x")
    ).toEqual([]);
  });
});

describe("toolGate", () => {
  const ctx = {
    sessionManager: {
      getBranch: () => [
        { type: "message", message: { role: "user" } },
        {
          type: "message",
          message: {
            role: "assistant",
            content: [
              { type: "toolCall", id: "1", name: "read" },
              { type: "toolCall", id: "2", name: "send" },
              { type: "toolCall", id: "3", name: "ask" },
            ],
          },
        },
      ],
    },
  };
  const handlerOf = (ext: any) => {
    let handler: any;
    ext({ on: (_: string, h: any) => (handler = h) });
    return handler;
  };

  it("shows each call with the rest of its batch, and passes the verdict on", async () => {
    const seen: any[] = [];
    const handler = handlerOf(
      toolGate((call) => {
        seen.push(call);
        return call.name === "send"
          ? { block: true, terminate: true, reason: "Held for a yes." }
          : undefined;
      })
    );
    const verdict = await handler({ toolCallId: "2", toolName: "send", input: { to: "x" } }, ctx);
    expect(verdict).toEqual({ block: true, terminate: true, reason: "Held for a yes." });
    expect(seen[0]).toMatchObject({ id: "2", name: "send", args: { to: "x" } });
    expect(seen[0].before.map((c: any) => c.id)).toEqual(["1"]);
    expect(seen[0].after.map((c: any) => c.id)).toEqual(["3"]);
    expect(await handler({ toolCallId: "1", toolName: "read" }, ctx)).toBeUndefined();
    expect(seen[1].args).toEqual({});
  });

  it("gives an empty batch for a call it can't place", () => {
    expect(batchOf(ctx, "nope")).toEqual({ before: [], after: [] });
    expect(batchOf(undefined, "1")).toEqual({ before: [], after: [] });
  });
});
