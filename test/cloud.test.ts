import { visibleWidth } from "@earendil-works/pi-tui";
import { afterEach, describe, expect, it, vi } from "vitest";

import { clock, CloudDriver, cloudExtension, cloudStream, footerText, newNotes, wakeupsText } from "../src/cli/cloud.js";
import { CloudApi, readNdjson, type CloudEvent, type TurnRequest, type WakeupList } from "../src/core/protocol.js";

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

const textOfMessage = (m: any): string => m.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("");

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

  it("picks a turn up again by itself when Pilot restarts, in the same chat and without the user's message", async () => {
    const waits: number[] = [];
    const cloud = fakeCloud([
      async function* () {
        yield { type: "thread", conversationId: "t9" };
        yield { type: "text", delta: "Reading the reviews. " };
        yield { type: "notice", text: "Pilot restarted for an update: carrying on in a moment." };
        yield { type: "resume", afterMs: 20_000 };
        yield { type: "done", conversationId: "t9" };
      },
      async function* () {
        yield { type: "text", delta: "Found 40 reviewers." };
        yield { type: "done", conversationId: "t9" };
      },
    ]);
    const driver = new CloudDriver(cloud.api, undefined);
    const { message } = await run(cloudStream(driver, async (ms) => void waits.push(ms)), [user("Find the reviewers")]);
    expect(waits).toEqual([20_000]);
    expect(cloud.turns).toHaveLength(2);
    expect(cloud.turns[1]).toEqual({ conversationId: "t9", bridge: undefined });
    expect(message.stopReason).toBe("stop");
    expect(textOfMessage(message)).toContain("Found 40 reviewers.");
  });

  it("carries on after a line that dropped mid-turn, waiting while Pilot comes back", async () => {
    const waits: number[] = [];
    let calls = 0;
    const api = {
      async turn(req: TurnRequest) {
        calls++;
        if (calls === 1)
          return (async function* (): AsyncGenerator<CloudEvent> {
            yield { type: "thread", conversationId: "t3" };
            yield { type: "text", delta: "Working. " };
            throw new Error("terminated");
          })();
        // Still restarting on the first try to carry on.
        if (calls === 2) throw Object.assign(new Error("Pilot is restarting. Try again in a moment."), { status: 503 });
        expect(req).toEqual({ conversationId: "t3", bridge: undefined });
        return (async function* (): AsyncGenerator<CloudEvent> {
          yield { type: "text", delta: "Done." };
          yield { type: "done", conversationId: "t3" };
        })();
      },
    } as unknown as CloudApi;
    const { message } = await run(cloudStream(new CloudDriver(api, undefined), async (ms) => void waits.push(ms)), [user("Go")]);
    expect(calls).toBe(3);
    expect(waits).toEqual([5_000, 10_000]);
    expect(message.stopReason).toBe("stop");
    expect(textOfMessage(message)).toBe("Working. Done.");
  });

  it("sends a message again when Pilot was restarting and it never got in", async () => {
    const sent: any[] = [];
    const api = {
      async turn(req: any) {
        sent.push(req);
        if (sent.length < 3) throw Object.assign(new Error("Pilot is restarting. Try again in a moment."), { status: 503 });
        return (async function* (): AsyncGenerator<CloudEvent> {
          yield { type: "text", delta: "Here." };
          yield { type: "done", conversationId: "t4" };
        })();
      },
    } as unknown as CloudApi;
    const { message } = await run(cloudStream(new CloudDriver(api, undefined), async () => {}), [user("Go")]);
    expect(sent).toEqual(Array(3).fill({ message: "Go", newThread: true, bridge: undefined }));
    expect(message.stopReason).toBe("stop");
    expect(textOfMessage(message)).toBe("Here.");
  });

  it("says so when a first turn dies before its chat is known (nothing to carry on in)", async () => {
    const api = {
      async turn() {
        return (async function* (): AsyncGenerator<CloudEvent> {
          yield { type: "text", delta: "Working. " };
          throw new Error("terminated");
        })();
      },
    } as unknown as CloudApi;
    const { message } = await run(cloudStream(new CloudDriver(api, undefined), async () => {}), [user("Go")]);
    expect(message.stopReason).toBe("error");
    expect(message.errorMessage).toContain("Send your message again");
  });

  it("sends a message typed mid-turn to the running turn, shows it where Pilot read it, and sends one it never read as the next message", async () => {
    let go!: () => void;
    const typed = new Promise<void>((r) => (go = r));
    const steers: any[] = [];
    const cloud = fakeCloud([
      async function* () {
        yield { type: "thread", conversationId: "t1" };
        yield { type: "text", delta: "Searching." };
        await typed;
        yield { type: "steered", id: steers[0].id, text: "Only Fortune 500" };
        yield { type: "text", delta: "Fortune 500 only, then." };
        yield { type: "done", conversationId: "t1" };
      },
    ]);
    (cloud.api as any).steer = async (req: any) => (steers.push(req), true);
    const driver = new CloudDriver(cloud.api, undefined);
    const later: string[] = [];
    driver.onUnread = (text) => later.push(text);
    // Nothing streams yet: Pi queues it as usual.
    expect(await driver.steer("too early")).toBe(false);
    const s = cloudStream(driver)(model, { messages: [user("Find leads")] } as any);
    const it = s[Symbol.asyncIterator]();
    while ((await it.next()).value?.type !== "text_delta");
    expect(await driver.steer("Only Fortune 500")).toBe(true);
    expect(await driver.steer("and in the US")).toBe(true);
    expect(steers.map((x) => [x.conversationId, x.text])).toEqual([
      ["t1", "Only Fortune 500"],
      ["t1", "and in the US"],
    ]);
    go();
    for (;;) if ((await it.next()).done) break;
    expect(textOfMessage(await s.result())).toBe("Searching.\n\n> Only Fortune 500\n\nFortune 500 only, then.");
    expect(later).toEqual(["and in the US"]);
  });

  it("an older server without steer (404) takes nothing: Pi queues the message as before", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 404 }));
    const api = new CloudApi("https://x", "k", fetchImpl as any);
    expect(await api.steer({ conversationId: "t1", id: "m", text: "hi" })).toBe(false);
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

describe("wake-ups in the footer", () => {
  const now = new Date(2026, 11, 1, 12, 0);
  const at = (h: number, m: number, day = 1) => new Date(2026, 11, day, h, m).toISOString();
  const two: WakeupList = {
    items: [
      { kind: "heartbeat", title: "Check-in every 6 hours", next: at(18, 0), detail: "Checks your campaigns" },
      { kind: "loop", title: "Screen web3 lists", next: at(13, 26), detail: "Repeats: every 45m" },
    ],
    next: at(13, 26),
    count: 2,
  };
  const flush = () => new Promise((r) => setImmediate(r));

  /** A cloud session's extension with a fake Pi and a fake terminal. */
  function session(wakeups: () => Promise<WakeupList | null>, driver?: any) {
    const handlers = new Map<string, (e: any, ctx: any) => Promise<unknown>>();
    const commands = new Map<string, any>();
    const api = { wakeups: vi.fn(wakeups) } as unknown as CloudApi & { wakeups: ReturnType<typeof vi.fn> };
    const said: any[] = [];
    const pi = {
      registerProvider() {},
      registerTool() {},
      registerCommand: (name: string, c: any) => commands.set(name, c),
      on: (event: string, h: any) => handlers.set(event, h),
      sendMessage: (m: any) => said.push(m),
    };
    cloudExtension({ host: "https://x.test", token: "xrk_1", email: "you@example.com" } as any, "/p", api, { driver })(pi as any);
    let footer: any;
    const notes: string[] = [];
    const state = { idle: true, redraws: 0 };
    const known: Record<string, unknown> = {
      setFooter: (f: any) => (footer = f({ requestRender: () => state.redraws++ }, { fg: (_c: string, t: string) => t })),
      notify: (t: string) => notes.push(t),
    };
    const ui = new Proxy(known, { get: (t, k: string) => (k in t ? t[k] : () => {}) });
    const ctx = { mode: "tui", cwd: "/p", ui, isIdle: () => state.idle };
    return {
      api,
      state,
      notes,
      said,
      ctx,
      fire: (event: string, e: any = {}) => handlers.get(event)!(e, ctx),
      footer: () => footer.render(200).join("").trim(),
      command: (name: string) => commands.get(name).handler("", ctx),
    };
  }

  afterEach(() => vi.useRealTimers());

  it("shows how many are set and the next one, in local time", () => {
    expect(footerText("~/p", two, now)).toBe("~/p  ·  Xreacher Pilot (cloud)  ·  ⏰ 2 set · next 13:26");
    expect(footerText("~/p", { items: [two.items[0]], next: null, count: 1 }, now)).toBe("~/p  ·  Xreacher Pilot (cloud)  ·  ⏰ 1 set");
    expect(footerText("~/p", { items: [], next: null, count: 0 }, now)).toBe("~/p  ·  Xreacher Pilot (cloud)");
    expect(footerText("~/p", null, now)).toBe("~/p  ·  Xreacher Pilot (cloud)");
    expect(clock(null, now)).toBe("");
  });

  it("gives the weekday within the week, the date later, and 'now' once due", () => {
    expect(clock(at(9, 5, 3), now)).toBe("Thu 09:05");
    expect(clock(at(9, 0, 7), now)).toBe("Mon 09:00");
    expect(clock(at(9, 0, 8), now)).toBe("Dec 8 09:00"); // a week ahead is not "Tue"
    expect(clock(new Date(2027, 0, 22, 9, 0).toISOString(), now)).toBe("Jan 22 09:00");
    expect(clock(at(11, 59), now)).toBe("now");
    expect(clock(at(12, 0), now)).toBe("now");
  });

  it("says when nothing will run at a time, and keeps to one line", () => {
    const paused = { ...two, next: null, off: "paused" };
    expect(footerText("~/p", paused, now)).toBe("~/p  ·  Xreacher Pilot (cloud)  ·  ⏰ paused");
    expect(footerText("~/p", { ...paused, off: "over_cap" }, now)).toBe("~/p  ·  Xreacher Pilot (cloud)  ·  ⏰ off · allowance used");
    expect(footerText("~/p", { ...paused, off: "new_reason" }, now)).toBe("~/p  ·  Xreacher Pilot (cloud)  ·  ⏰ off");
    expect(wakeupsText({ ...two, off: "paused" }, now)).toMatch(/^Pilot is paused: .*\nSet \(2\):\n• Check-in/);
    const where = "~/projects/acme-outreach";
    const line = footerText(where, { ...two, next: at(9, 0, 2) }, now, 80); // 81 cells uncut
    expect(line).toBe("~/projects/acme-outrea…  ·  Xreacher Pilot (cloud)  ·  ⏰ 2 set · next Wed 09:00");
    expect(visibleWidth(line)).toBe(80);
    expect(footerText(where, null, now, 80)).toBe(`${where}  ·  Xreacher Pilot (cloud)`);
    expect(footerText(where, two, now, 40)).toBe("~/projects/acme-outreach  ·  Xreacher P…");
    expect(footerText("~/プロジェクト", two, now, 59)).toBe("~/プ…  ·  Xreacher Pilot (cloud)  ·  ⏰ 2 set · next 13:26"); // no half of a wide character
  });

  it("lists them for /wakeups", () => {
    expect(wakeupsText(two, now)).toBe(
      "Pilot will check back (2):\n• Check-in every 6 hours · next 18:00\n  Checks your campaigns\n• Screen web3 lists · next 13:26\n  Repeats: every 45m",
    );
    expect(wakeupsText({ items: [], next: null, count: 0 }, now)).toMatch(/^Nothing/);
    expect(wakeupsText(null, now)).toMatch(/doesn't list/);
  });

  it("refreshes on start, after each turn and every minute while idle, never two at once", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    vi.setSystemTime(now);
    let hold: (() => void) | null = null;
    const s = session(async () => two);
    await s.fire("session_start", { reason: "startup" });
    await flush();
    expect(s.api.wakeups).toHaveBeenCalledTimes(1);
    expect(s.footer()).toBe("/p  ·  Xreacher Pilot (cloud)  ·  ⏰ 2 set · next 13:26");
    expect(s.state.redraws).toBe(1);

    await s.fire("agent_end");
    expect(s.api.wakeups).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.api.wakeups).toHaveBeenCalledTimes(3);
    s.state.idle = false; // a turn is running: the turn's end refreshes
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.api.wakeups).toHaveBeenCalledTimes(3);

    s.api.wakeups.mockImplementation(() => new Promise<WakeupList>((r) => (hold = () => r(two))));
    await s.fire("agent_end");
    await s.fire("agent_end");
    expect(s.api.wakeups).toHaveBeenCalledTimes(4);
    hold!();
    await flush();

    await s.fire("session_shutdown");
    s.state.idle = true;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(s.api.wakeups).toHaveBeenCalledTimes(4);
  });

  it("stays quiet on errors and shows nothing from an older server", async () => {
    let answer: () => Promise<WakeupList | null> = async () => two;
    const s = session(() => answer());
    await s.fire("session_start", { reason: "startup" });
    await flush();
    answer = async () => Promise.reject(new Error("Xreacher answered 502"));
    await s.fire("agent_end");
    await flush();
    expect(s.footer()).toContain("⏰ 2 set"); // keeps what it showed
    answer = async () => null; // 404
    await s.fire("agent_end");
    await flush();
    expect(s.footer()).toBe("/p  ·  Xreacher Pilot (cloud)");
    await s.fire("session_shutdown");
  });

  it("shows nothing and stops asking once the key is dead (401)", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    vi.setSystemTime(now);
    let answer: () => Promise<WakeupList | null> = async () => two;
    const s = session(() => answer());
    await s.fire("session_start", { reason: "startup" });
    await flush();
    expect(s.footer()).toContain("⏰ 2 set");
    answer = async () => Promise.reject(Object.assign(new Error("Your login expired. Run xr login."), { status: 401 }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.footer()).toBe("/p  ·  Xreacher Pilot (cloud)");
    await vi.advanceTimersByTimeAsync(180_000);
    await s.fire("agent_end");
    expect(s.api.wakeups).toHaveBeenCalledTimes(2);
  });

  it("shows what Pilot wrote into this chat on its own while xr is open, once, never what was there before", async () => {
    // The owner's terminal chat (12-18): Pilot watched 15 scrapes and said it would carry on when they filled.
    // Its report would land in the chat and on Telegram; the terminal showed nothing until he wrote again.
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    vi.setSystemTime(now);
    const old = { id: "n0", text: "An older note" };
    const report = { id: "n1", text: "**Add the owners**\n\nAdded 212 people to the campaign." };
    let notes = [old];
    const driver = { conversationId: "chat-1" };
    const s = session(async () => ({ ...two, notes }), driver);
    await s.fire("session_start", { reason: "startup" });
    await flush();
    expect(s.api.wakeups).toHaveBeenLastCalledWith("chat-1");
    expect(s.said).toEqual([]); // from before: not shown again

    notes = [old, report];
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.said).toEqual([{ customType: "Pilot", content: report.text, display: true }]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.said).toHaveLength(1); // once

    // Another chat (/chats): its notes are from before, until a new one comes.
    driver.conversationId = "chat-2";
    await s.fire("agent_end");
    await flush();
    expect(s.said).toHaveLength(1);
    await s.fire("session_shutdown");
  });

  it("asks for no notes before the chat has an id, and the older API call still works", async () => {
    const s = session(async () => two, {});
    await s.fire("session_start", { reason: "startup" });
    await flush();
    expect(s.api.wakeups).toHaveBeenLastCalledWith(undefined);
    expect(newNotes({ seen: new Set() }, undefined, [{ id: "a", text: "x" }])).toEqual([]);
    await s.fire("session_shutdown");
  });

  it("prints the list for /wakeups", async () => {
    const s = session(async () => two);
    await s.command("wakeups");
    expect(s.notes[0]).toMatch(/^Pilot will check back \(2\):\n• Check-in every 6 hours/);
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
    await expect(new CloudApi("https://x.test", "xrk_1", f).wakeups()).rejects.toMatchObject({ status: 401 });
  });

  it("reads the workspace's skills, and nothing from a server without them (404)", async () => {
    const seen: string[] = [];
    const list = { skills: [{ name: "grilling", description: "Grill the user" }] };
    const f = (async (url: string) => {
      seen.push(url);
      return new Response(JSON.stringify(list), { status: 200 });
    }) as any;
    expect(await new CloudApi("https://x.test", "xrk_1", f).skills()).toEqual(list);
    expect(seen).toEqual(["https://x.test/api/pilot/cli/skills"]);
    const old = (async () => new Response("Not found", { status: 404 })) as any;
    expect(await new CloudApi("https://x.test", "xrk_1", old).skills()).toBeNull();
  });

  it("reads the wake-ups, and nothing from a server without them (404)", async () => {
    const seen: string[] = [];
    const list = { items: [], next: null, count: 0 };
    const f = (async (url: string) => {
      seen.push(url);
      return new Response(JSON.stringify(list), { status: 200 });
    }) as any;
    expect(await new CloudApi("https://x.test", "xrk_1", f).wakeups()).toEqual(list);
    expect(seen).toEqual(["https://x.test/api/pilot/cli/wakeups"]);
    await new CloudApi("https://x.test", "xrk_1", f).wakeups("6b23 57");
    expect(seen.at(-1)).toBe("https://x.test/api/pilot/cli/wakeups?chat=6b23%2057");
    const old = (async () => new Response("Not found", { status: 404 })) as any;
    expect(await new CloudApi("https://x.test", "xrk_1", old).wakeups()).toBeNull();
  });

  it("takes a 404 on a bridge result as the cloud having stopped waiting", async () => {
    const f = (async () => new Response(JSON.stringify({ ok: false }), { status: 404 })) as any;
    await expect(new CloudApi("https://x.test", "xrk_1", f).bridge({ id: "b1", text: "done" })).resolves.toBeUndefined();
  });
});

describe("resuming an older chat", () => {
  const threads = { main: "m1", threads: [{ id: "t9", title: "Sales coaches LinkedIn", updatedAt: null }, { id: "m1", title: "Main", updatedAt: null }] };
  const api = { threads: async () => threads } as any;

  it("--continue goes back into the latest chat", async () => {
    const { continueLatest } = await import("../src/cli/cloud.js");
    const driver: any = { newThread: true };
    const said: string[] = [];
    await continueLatest(api, driver, (t) => said.push(t));
    expect(driver).toMatchObject({ conversationId: "t9", newThread: false });
    expect(said).toEqual(["Continuing: Sales coaches LinkedIn"]);
    const none: any = { newThread: true };
    await continueLatest({ threads: async () => ({ main: null, threads: [] }) } as any, none, () => {});
    expect(none).toEqual({ newThread: true });
  });

  it("/resume picks one (or a new chat, or the main thread)", async () => {
    const { pickChat } = await import("../src/cli/cloud.js");
    const run = async (choose: (o: string[]) => string | undefined) => {
      const driver: any = { newThread: true, close: () => {} };
      await pickChat(api, driver, { select: async (_t, o) => choose(o), notify: () => {} });
      return driver;
    };
    expect(await run((o) => o[2])).toMatchObject({ conversationId: "t9", newThread: false });
    expect(await run((o) => o[1])).toMatchObject({ conversationId: undefined, newThread: false });
    expect(await run((o) => o[0])).toMatchObject({ conversationId: undefined, newThread: true });
    expect(await run(() => undefined)).toEqual(expect.objectContaining({ newThread: true }));
  });

  it("Pilot's chats are what /resume (and ctrl+r) shows, not Pi's empty session list", async () => {
    const { cloudResumeList } = await import("../src/cli/cloud.js");
    const driver: any = { newThread: true, close: () => {} };
    let piList = 0;
    let picked: string[] = [];
    const proto: any = {
      showSessionSelector: async () => {
        piList++;
      },
      showExtensionSelector: async (title: string, options: string[]) => {
        picked = [title, ...options];
        return options[2];
      },
      showStatus: () => {},
      showError: (text: string) => picked.push(text),
    };
    cloudResumeList(api, driver, proto);
    await proto.showSessionSelector.call(proto);
    expect(piList).toBe(0);
    expect(picked[0]).toBe("Pilot chats (★ = main thread)");
    expect(picked).toContain("1. Sales coaches LinkedIn");
    expect(driver).toMatchObject({ conversationId: "t9", newThread: false });
  });

  it("a cloud that can't be reached says so instead of showing Pi's list", async () => {
    const { cloudResumeList } = await import("../src/cli/cloud.js");
    let piList = 0;
    const said: string[] = [];
    const proto: any = {
      showSessionSelector: async () => {
        piList++;
      },
      showExtensionSelector: async () => undefined,
      showStatus: () => {},
      showError: (text: string) => said.push(text),
    };
    cloudResumeList({ threads: async () => Promise.reject(new Error("offline")) } as any, { newThread: true, close: () => {} }, proto);
    await proto.showSessionSelector.call(proto);
    expect(piList).toBe(0);
    expect(said).toEqual(["Couldn't load your chats. Try /resume again."]);
  });
});
