import { describe, expect, it } from "vitest";

import { CloudDriver, cloudStream } from "../src/cli/cloud.js";
import { CloudApi, readNdjson, type CloudEvent, type TurnRequest } from "../src/core/protocol.js";

/** A fake cloud: each turn POST gets the next script; a script may pause on a bridge call until its result is posted. */
function fakeCloud(scripts: ((req: TurnRequest, bridge: () => Promise<any>) => AsyncGenerator<CloudEvent>)[]) {
  const turns: TurnRequest[] = [];
  const results: any[] = [];
  let resolveBridge: ((r: any) => void) | null = null;
  const api = {
    async turn(req: TurnRequest) {
      turns.push(req);
      const script = scripts.shift()!;
      // The real cloud waits on its own; here the result may already be in when the script asks.
      return script(req, () => (results.length ? Promise.resolve(results.at(-1)) : new Promise((r) => (resolveBridge = r))));
    },
    async bridge(result: any) {
      results.push(result);
      resolveBridge?.(result);
    },
    async threads() {
      return { main: null, threads: [] };
    },
  } as unknown as CloudApi;
  return { api, turns, results };
}

const model: any = { api: "xreacher-cloud", provider: "xreacher", id: "pilot" };
const user = (text: string) => ({ role: "user", content: [{ type: "text", text }] });
const toolResult = (toolCallId: string, text: string, isError = false) => ({ role: "toolResult", toolCallId, content: [{ type: "text", text }], isError });

async function run(stream: (m: any, c: any, o?: any) => any, messages: any[]) {
  const s = stream(model, { messages });
  const types: string[] = [];
  for await (const e of s) types.push(e.type);
  return { types, message: await s.result() };
}

describe("the cloud as Pi's model", () => {
  it("streams Pilot's words and steps, and remembers the thread", async () => {
    const cloud = fakeCloud([
      async function* () {
        yield { type: "text", delta: "Looking. " };
        yield { type: "tool", id: "c1", title: "Reading your campaigns", status: "running" };
        yield { type: "tool", id: "c1", title: "", status: "success", result: "3 campaigns" };
        yield { type: "text", delta: "3 campaigns are sending." };
        yield { type: "done", conversationId: "t1" };
      },
      async function* () {
        yield { type: "done", conversationId: "t1" };
      },
    ]);
    const driver = new CloudDriver(cloud.api, { cwd: "/p", os: "linux", tools: ["read"] });
    const { message } = await run(cloudStream(driver), [user("How are my campaigns?")]);
    // Each xr start is its own chat: the first turn asks for a new one, the next ones continue it.
    expect(cloud.turns[0]).toEqual({ message: "How are my campaigns?", newThread: true, bridge: { cwd: "/p", os: "linux", tools: ["read"] } });
    expect(message.stopReason).toBe("stop");
    expect(message.content).toEqual([
      { type: "text", text: "Looking. " },
      { type: "thinking", thinking: "› Reading your campaigns" },
      { type: "text", text: "3 campaigns are sending." },
    ]);
    await run(cloudStream(driver), [user("And now?")]);
    expect(cloud.turns[1].conversationId).toBe("t1");
  });

  it("turns a bridge call into a local tool call and posts its result back to the same stream", async () => {
    const cloud = fakeCloud([
      async function* (_req, bridge) {
        yield { type: "bridge", id: "b1", tool: "read", args: { path: "leads.csv" } };
        const r = await bridge();
        yield { type: "text", delta: `Got: ${r.text}` };
        yield { type: "done", conversationId: "t1" };
      },
    ]);
    const driver = new CloudDriver(cloud.api, undefined);
    const stream = cloudStream(driver);
    const first = await run(stream, [user("Import leads.csv")]);
    expect(first.message.stopReason).toBe("toolUse");
    expect(first.message.content).toEqual([{ type: "toolCall", id: "xr_b1", name: "read", arguments: { path: "leads.csv" } }]);

    const second = await run(stream, [user("Import leads.csv"), first.message, toolResult("xr_b1", "name,handle")]);
    expect(cloud.results).toEqual([{ id: "b1", text: "name,handle", isError: false }]);
    expect(cloud.turns).toHaveLength(1); // read on, no new turn
    expect(second.message.content).toEqual([{ type: "text", text: "Got: name,handle" }]);
  });

  it("asks Pilot's question locally and sends the answer as the next turn", async () => {
    const cloud = fakeCloud([
      async function* () {
        yield { type: "text", delta: "Which channel?" };
        yield { type: "ask", id: "q1", question: "Which channel?", options: [{ label: "X", value: "x" }], allowCustom: true };
        yield { type: "done" };
      },
      async function* () {
        yield { type: "text", delta: "X it is." };
        yield { type: "done" };
      },
    ]);
    const stream = cloudStream(new CloudDriver(cloud.api, undefined));
    const first = await run(stream, [user("Build a campaign")]);
    const call: any = first.message.content.at(-1);
    expect(call).toMatchObject({ type: "toolCall", name: "xreacher_ask", arguments: { question: "Which channel?" } });
    await run(stream, [first.message, toolResult(call.id, "x")]);
    expect(cloud.turns[1]).toMatchObject({ answers: { q1: "x" } });
  });

  it("asks for a yes locally and sends the decision", async () => {
    const cloud = fakeCloud([
      async function* () {
        yield { type: "confirm", approvalId: "a1", title: "Launch c1?", body: "Messages go out.", confirmLabel: "Launch" };
        yield { type: "done" };
      },
      async function* () {
        yield { type: "text", delta: "Live." };
        yield { type: "done" };
      },
    ]);
    const stream = cloudStream(new CloudDriver(cloud.api, undefined));
    const first = await run(stream, [user("Launch it")]);
    const call: any = first.message.content.at(-1);
    expect(call.name).toBe("xreacher_confirm");
    await run(stream, [first.message, toolResult(call.id, "approved")]);
    expect(cloud.turns[1]).toMatchObject({ approval: { id: "a1", decision: "approved" } });
  });

  it("starts nothing when a question is dismissed", async () => {
    const cloud = fakeCloud([
      async function* () {
        yield { type: "ask", id: "q1", question: "Which?", options: [], allowCustom: true };
        yield { type: "done" };
      },
    ]);
    const stream = cloudStream(new CloudDriver(cloud.api, undefined));
    const first = await run(stream, [user("Hi")]);
    const call: any = first.message.content.at(-1);
    const second = await run(stream, [first.message, toolResult(call.id, "")]);
    expect(cloud.turns).toHaveLength(1);
    expect(second.message.stopReason).toBe("stop");
  });

  it("never sends the user's message again for a result whose stream is gone", async () => {
    const cloud = fakeCloud([
      async function* () {
        yield { type: "bridge", id: "b1", tool: "ls", args: {} };
      },
    ]);
    const driver = new CloudDriver(cloud.api, undefined);
    const stream = cloudStream(driver);
    const first = await run(stream, [user("List files")]);
    driver.close(); // Esc while the tool ran
    const second = await run(stream, [user("List files"), first.message, toolResult("xr_b1", "a.csv")]);
    expect(cloud.turns).toHaveLength(1);
    expect(second.message.stopReason).toBe("stop");
  });

  it("reports a cloud that can't be reached as an error", async () => {
    const api = { turn: async () => Promise.reject(new Error("Your login expired. Run xr login.")) } as unknown as CloudApi;
    const { message } = await run(cloudStream(new CloudDriver(api, undefined)), [user("Hi")]);
    expect(message).toMatchObject({ stopReason: "error", errorMessage: "Your login expired. Run xr login." });
  });

  it("says to send again when the stream drops mid-turn (Pilot restarted)", async () => {
    const api = {
      turn: async () =>
        (async function* () {
          yield { type: "text", delta: "Looking. " };
          throw new TypeError("terminated");
        })(),
    } as unknown as CloudApi;
    const { message } = await run(cloudStream(new CloudDriver(api, undefined)), [user("Hi")]);
    expect(message).toMatchObject({ stopReason: "error", errorMessage: expect.stringContaining("Send your message again") });
  });
});

describe("protocol", () => {
  it("reads NDJSON split anywhere, skipping broken lines", async () => {
    const text = '{"type":"text","delta":"a"}\n\nnot json\n{"type":"done","conversationId":"t"}';
    const enc = new TextEncoder().encode(text);
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < enc.length; i += 5) c.enqueue(enc.slice(i, i + 5));
        c.close();
      },
    });
    const out: CloudEvent[] = [];
    for await (const e of readNdjson(body)) out.push(e);
    expect(out).toEqual([{ type: "text", delta: "a" }, { type: "done", conversationId: "t" }]);
  });

  it("sends the token and explains a 401", async () => {
    const seen: any[] = [];
    const f = (async (url: string, init: any) => {
      seen.push([url, init.headers.Authorization]);
      return new Response(JSON.stringify({ error: "Not logged in" }), { status: 401 });
    }) as any;
    await expect(new CloudApi("https://x.test", "xrk_1", f).threads()).rejects.toThrow("xr login");
    expect(seen).toEqual([["https://x.test/api/pilot/cli/threads", "Bearer xrk_1"]]);
  });

  it("takes a 404 on a bridge result as the cloud having stopped waiting", async () => {
    const f = (async () => new Response(JSON.stringify({ ok: false }), { status: 404 })) as any;
    await expect(new CloudApi("https://x.test", "xrk_1", f).bridge({ id: "b1", text: "done" })).resolves.toBeUndefined();
  });
});
