import { randomUUID } from "node:crypto";

import {
  createAssistantMessageEventStream,
  type Api,
  type AssistantMessage,
  type AssistantMessageEventStream,
  type Model,
  type SimpleStreamOptions,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { InteractiveMode, type ExtensionAPI, type ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { sliceByColumn, Text, visibleWidth } from "@earendil-works/pi-tui";

import { BRIDGE_TOOLS, CloudApi, type CloudEvent, type TurnRequest, type WakeupList } from "../core/protocol.js";
import type { Auth } from "./auth.js";
import { folderLabel, mountSplash, VERSION } from "./splash.js";

/**
 * Logged in, the cloud is the model: Pi's own TUI with "xreacher/pilot" as a
 * custom provider. Pilot's words stream as the assistant message, its cloud
 * steps as thinking lines. When the cloud asks for a local tool (a bridge call),
 * the provider ends the message with that tool call, so Pi runs it here, with
 * the fence, and the next provider call posts the result back and reads on from
 * the same stream. Pilot's questions and yes/no cards are local tool calls too
 * (xreacher_ask, xreacher_confirm), answered with Pi's dialogs.
 */

type Waiting =
  | { kind: "bridge"; callId: string; bridgeId: string }
  | { kind: "ask"; callId: string; questionId: string }
  | { kind: "confirm"; callId: string; approvalId: string };

/** Nothing to ask the cloud: an ended turn (with its last word, so it is not taken for a dropped line). */
const none = async function* (): AsyncGenerator<CloudEvent> {
  yield { type: "done" };
};

/** The text of a message's content (a string or blocks). */
const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((b: any) => (b?.type === "text" ? b.text : b?.type === "image" ? "[image]" : "")).join("")
      : "";

/** One CLI's conversation with the cloud: the open turn stream and what the last message waits on. */
export class CloudDriver {
  conversationId?: string;
  /** Until the first turn names its chat: a new one (false: the workspace's main thread). */
  newThread = true;
  private events: AsyncGenerator<CloudEvent> | null = null;
  private abort: AbortController | null = null;
  private waiting: Waiting | null = null;
  /** The request that never got in (Pilot was restarting): resume() sends it again. */
  unsent: TurnRequest | null = null;
  /** Messages sent to the running turn (steer) that it has not read yet. */
  private unread = new Map<string, string>();
  /** What the turn never read, when it ends: sent as the next message. */
  onUnread: (text: string) => void = () => {};

  constructor(
    private readonly api: CloudApi,
    private readonly bridge: TurnRequest["bridge"],
  ) {}

  /** The events that answer the transcript's last message: a tool result for the call that waits, or a new turn. */
  async next(context: TranscriptContext): Promise<AsyncGenerator<CloudEvent>> {
    const last: any = context.messages.at(-1);
    const w = this.waiting;
    this.waiting = null;
    if (last?.role === "toolResult" && w && last.toolCallId === w.callId) {
      const text = textOf(last.content);
      if (w.kind === "bridge" && this.events) {
        await this.api.bridge({ id: w.bridgeId, text, isError: Boolean(last.isError) });
        return this.events;
      }
      // Dismissed without an answer: the cloud keeps the question; a typed message answers it.
      if (!text || last.isError) return none();
      if (w.kind === "ask") return this.start({ answers: { [w.questionId]: text } });
      if (w.kind === "confirm")
        return this.start({ approval: { id: w.approvalId, decision: text === "approved" ? "approved" : "rejected" } });
    }
    // A tool result nothing waits on (its stream is gone): never send the user's message again.
    if (last?.role === "toolResult") return none();
    const user = [...context.messages].reverse().find((m: any) => m.role === "user") as any;
    return this.start({ message: textOf(user?.content).trim() });
  }

  /**
   * A message typed while a turn streams goes to that turn, which reads it
   * after its current step. False: no turn to send it to (Pi queues it as usual).
   */
  async steer(text: string): Promise<boolean> {
    if (!this.events || !this.conversationId) return false;
    const id = randomUUID();
    this.unread.set(id, text);
    const queued = await this.api.steer({ conversationId: this.conversationId, id, text }).catch(() => false);
    if (!queued) this.unread.delete(id);
    return queued;
  }

  /** The turn read it: the words to show where it did. */
  read(id: string): boolean {
    return this.unread.delete(id);
  }

  /** The turn's stream ended for good (a carry-on keeps them): what it never read is sent as the next message. */
  settle(): void {
    const left = [...this.unread.values()];
    this.unread.clear();
    for (const text of left) this.onUnread(text);
  }

  wait(w: Waiting): void {
    this.waiting = w;
  }

  /** Carry on with the turn that was cut (a turn with no message, in the same chat), or send again what never got in. */
  resume(): Promise<AsyncGenerator<CloudEvent>> {
    return this.start(this.unsent ?? {});
  }

  /** The turn ended (or was given up): nothing streams any more. */
  close(): void {
    this.abort?.abort();
    this.abort = null;
    this.events = null;
  }

  private async start(req: TurnRequest): Promise<AsyncGenerator<CloudEvent>> {
    this.close();
    this.abort = new AbortController();
    const chat = this.conversationId ? { conversationId: this.conversationId } : this.newThread ? { newThread: true } : {};
    this.unsent = req;
    this.events = await this.api.turn({ ...req, ...chat, bridge: this.bridge }, this.abort.signal);
    this.unsent = null;
    return this.events;
  }
}

/** Builds the assistant message block by block, with Pi's stream events. */
function writer(stream: AssistantMessageEventStream, output: AssistantMessage) {
  let open: "text" | "thinking" | null = null;
  const at = () => output.content.length - 1;
  const end = () => {
    const block: any = output.content[at()];
    if (open === "text") stream.push({ type: "text_end", contentIndex: at(), content: block.text, partial: output });
    if (open === "thinking") stream.push({ type: "thinking_end", contentIndex: at(), content: block.thinking, partial: output });
    open = null;
  };
  const add = (kind: "text" | "thinking", delta: string) => {
    if (open !== kind) {
      end();
      output.content.push(kind === "text" ? { type: "text", text: "" } : { type: "thinking", thinking: "" });
      stream.push({ type: kind === "text" ? "text_start" : "thinking_start", contentIndex: at(), partial: output });
      open = kind;
    }
    const block: any = output.content[at()];
    if (kind === "text") block.text += delta;
    else block.thinking += delta;
    stream.push({ type: kind === "text" ? "text_delta" : "thinking_delta", contentIndex: at(), delta, partial: output });
  };
  return {
    text: (delta: string) => add("text", delta),
    step: (line: string) => add("thinking", `${output.content.at(-1)?.type === "thinking" ? "\n" : ""}${line}`),
    call(id: string, name: string, args: Record<string, unknown>) {
      end();
      const toolCall = { type: "toolCall" as const, id, name, arguments: args as any };
      output.content.push(toolCall);
      stream.push({ type: "toolcall_start", contentIndex: at(), partial: output });
      stream.push({ type: "toolcall_end", contentIndex: at(), toolCall, partial: output });
    },
    end,
  };
}

/**
 * A turn that was cut by something that is not the user's doing (Pilot
 * restarted for an update, the connection dropped, one request's time ran out)
 * is picked up again by itself: a turn with no message in the same chat, after
 * a wait, tried again while Pilot is still coming back. Nobody has to type
 * "go on".
 */
const RESUME_WAITS_MS = [5_000, 10_000, 20_000, 30_000, 30_000, 30_000];
/** Times one message's turn is picked up again. */
const MAX_RESUMES = 12;
/** The line or Pilot went away (undici's words, and the app's while its worker restarts). */
const wentAway = (error: unknown): boolean => {
  const said = error instanceof Error ? error.message : String(error);
  const status = (error as any)?.status;
  return status === 502 || status === 503 || status === 504 || /^(terminated|fetch failed|other side closed)|restarting|ECONNRESET|socket hang up/i.test(said);
};
const sleepFor = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
  });

/** Pi's streamSimple for the cloud model. `sleep` is the wait before a turn is picked up again (tests pass their own). */
export function cloudStream(driver: CloudDriver, sleep: (ms: number, signal?: AbortSignal) => Promise<void> = sleepFor) {
  return (model: Model<Api>, context: TranscriptContext, options?: SimpleStreamOptions): AssistantMessageEventStream => {
    const stream = createAssistantMessageEventStream();
    const output: AssistantMessage = {
      role: "assistant",
      content: [],
      api: model.api,
      provider: model.provider,
      model: model.id,
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: "pending",
      timestamp: Date.now(),
    } as AssistantMessage;

    (async () => {
      try {
        // Esc in Pi ends the turn in the cloud too (it sees the stream close).
        options?.signal?.addEventListener("abort", () => driver.close(), { once: true });
        let events: AsyncGenerator<CloudEvent> | null = null;
        stream.push({ type: "start", partial: output });
        const w = writer(stream, output);
        let ask: Extract<CloudEvent, { type: "ask" }> | undefined;
        let confirm: Extract<CloudEvent, { type: "confirm" }> | undefined;
        let bridged = false;
        const stopped = () => Boolean(options?.signal?.aborted);
        for (let resumes = 0; ; resumes++) {
          /** How long to wait before carrying on by itself; null: the turn ended as it should. */
          let again: number | null = null;
          let finished = false;
          let failed = false;
          try {
            events ??= await driver.next(context);
            // Read by hand: leaving a for-await would close the stream, and a bridge call reads on later.
            for (;;) {
              const { value: e, done } = await events.next();
              if (done) break;
              if (e.type === "text") w.text(e.delta);
              else if (e.type === "tool" && e.status === "running") w.step(`› ${e.title}`);
              else if (e.type === "tool" && e.status === "error" && e.result) w.step(`  failed: ${e.result}`);
              else if (e.type === "notice") w.text(`\n\n${e.text}\n\n`);
              // What the user sent while it worked, where Pilot read it.
              else if (e.type === "steered") {
                if (driver.read(e.id)) w.text(`\n\n> ${e.text.replace(/\n/g, "\n> ")}\n\n`);
              }
              else if (e.type === "error") {
                failed = true;
                w.text(`\n\n**Error:** ${e.message}`);
              } else if (e.type === "ask") ask = e;
              else if (e.type === "confirm") confirm = e;
              else if (e.type === "thread") driver.conversationId = e.conversationId;
              else if (e.type === "resume") again = e.afterMs;
              else if (e.type === "bridge") {
                const callId = `xr_${e.id}`;
                w.call(callId, e.tool, e.args);
                driver.wait({ kind: "bridge", callId, bridgeId: e.id });
                bridged = true;
                break; // the stream stays open: the next call reads on after the result
              } else if (e.type === "done") {
                if (e.conversationId) driver.conversationId = e.conversationId;
                finished = true;
                break;
              }
            }
            // The stream ended without its last word: the line or Pilot went away mid-turn.
            if (!bridged && !finished && !failed) again ??= RESUME_WAITS_MS[0];
          } catch (error) {
            if (stopped() || !wentAway(error)) throw error;
            again = RESUME_WAITS_MS[0];
          }
          // Carrying on needs the chat: a first turn that died before naming it can't be continued. One that never got in is sent again.
          if (bridged || again === null || ask || confirm || stopped() || resumes >= MAX_RESUMES || !(driver.conversationId || driver.unsent)) {
            if (again !== null && !bridged && !ask && !confirm && !finished && !stopped())
              throw new Error("The connection to Pilot dropped (it may have restarted). Send your message again.");
            break;
          }
          w.step(driver.unsent ? "› Pilot is restarting: your message goes in as soon as it is back" : "› Carrying on");
          let next: AsyncGenerator<CloudEvent> | null = null;
          for (let attempt = 0; !next && !stopped(); attempt++) {
            await sleep(attempt ? RESUME_WAITS_MS[Math.min(attempt, RESUME_WAITS_MS.length - 1)] : again, options?.signal);
            if (stopped()) break;
            try {
              next = await driver.resume();
            } catch (error) {
              // Still coming back: wait and try again, a few times.
              if (!wentAway(error) || attempt >= RESUME_WAITS_MS.length - 1) throw error;
            }
          }
          if (!next) break;
          events = next;
        }
        if (!bridged) {
          driver.close();
          driver.settle();
          if (confirm) {
            const callId = `xr_confirm_${confirm.approvalId}`;
            w.call(callId, "xreacher_confirm", { title: confirm.title, body: confirm.body, confirmLabel: confirm.confirmLabel });
            driver.wait({ kind: "confirm", callId, approvalId: confirm.approvalId });
          } else if (ask) {
            const callId = `xr_ask_${ask.id}`;
            w.call(callId, "xreacher_ask", { question: ask.question, options: ask.options, allowCustom: ask.allowCustom });
            driver.wait({ kind: "ask", callId, questionId: ask.id });
          }
        }
        w.end();
        output.stopReason = output.content.some((b) => b.type === "toolCall") ? "toolUse" : "stop";
        stream.push({ type: "done", reason: output.stopReason as "stop" | "toolUse", message: output });
      } catch (error) {
        driver.close();
        driver.settle();
        output.stopReason = options?.signal?.aborted ? "aborted" : "error";
        const said = error instanceof Error ? error.message : String(error);
        // The stream broke mid-turn (undici's "terminated"): Pilot restarted, the next message works.
        output.errorMessage = /^(terminated|fetch failed|other side closed)/i.test(said)
          ? "The connection to Pilot dropped (it may have restarted). Send your message again."
          : said;
        stream.push({ type: "error", reason: output.stopReason as "aborted" | "error", error: output });
      }
      stream.end();
    })();
    return stream;
  };
}

/** A wake-up's time, local: "13:26" today, "Tue 09:00" within the week, "Dec 22 09:00" later, "now" once due; "" without one. */
export function clock(iso: string | null, now = new Date()): string {
  const at = new Date(iso ?? NaN);
  if (Number.isNaN(at.getTime())) return "";
  if (at.getTime() <= now.getTime()) return "now";
  const days = Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);
  const date: Intl.DateTimeFormatOptions = days < 7 ? { weekday: "short" } : { month: "short", day: "numeric" };
  const day = days ? `${at.toLocaleDateString("en-US", date)} ` : "";
  return `${day}${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
}

/** Why the check-in and schedules don't run now (the server's `off`): in the footer, and in /wakeups. */
const OFF: Record<string, [string, string]> = {
  paused: ["paused", "Pilot is paused: the check-in and schedules wait until you unpause it."],
  off: ["off", "Pilot doesn't run on its own in this workspace."],
  pro: ["off · needs Pro", "The check-in, schedules and jobs run on Pro only."],
  over_cap: ["off · allowance used", "This week's Pilot allowance is used up: the check-in, schedules and jobs wait for next week."],
};
const offWords = (off: string) => OFF[off] ?? ["off", "Pilot doesn't come back on its own right now."];

/** `s` cut to `n` cells with "…"; no escape codes (truncateToWidth's resets would undo the footer's dim). */
const cut = (s: string, n: number) => (visibleWidth(s) <= n ? s : n > 0 ? `${sliceByColumn(s, 0, n - 1, true)}…` : "");

/** The cloud footer, one line of `width`: with what will bring Pilot back on its own when anything is set; a long folder is cut first. */
export function footerText(where: string, w: WakeupList | null, now = new Date(), width = Infinity): string {
  const next = clock(w?.next ?? null, now);
  const state = w?.off ? offWords(w.off)[0] : `${w?.count} set${next ? ` · next ${next}` : ""}`;
  const tail = `  ·  Xreacher Pilot (cloud)${w?.count ? `  ·  ⏰ ${state}` : ""}`;
  const room = width - visibleWidth(tail);
  return room > 0 ? cut(where, room) + tail : cut(where + tail, width);
}

/**
 * Which of a chat's notes to show now: none the first time a chat is seen (they are from before), then the new ones.
 * A job's report and a list that is in land in the chat while xr sits open; before, they showed nothing until the next message.
 */
export function newNotes(
  memo: { chat?: string; seen: Set<string> },
  chat: string | undefined,
  notes: { id: string; text: string }[] = [],
): { id: string; text: string }[] {
  if (!chat) return [];
  const first = memo.chat !== chat;
  if (first) {
    memo.chat = chat;
    memo.seen = new Set();
  }
  const fresh = notes.filter((n) => !memo.seen.has(n.id));
  for (const n of fresh) memo.seen.add(n.id);
  return first ? [] : fresh;
}

/** What /wakeups prints. */
export function wakeupsText(w: WakeupList | null, now = new Date()): string {
  if (!w) return "This Xreacher doesn't list wake-ups yet.";
  if (!w.items.length) return "Nothing brings Pilot back on its own. Ask it to check back on something.";
  const rows = w.items.map((i) => {
    const at = clock(i.next, now);
    return `• ${i.title}${at ? ` · next ${at}` : ""}\n  ${i.detail}`;
  });
  const n = w.items.length;
  const head = w.off ? [offWords(w.off)[1], `Set (${n}):`] : [`Pilot will check back (${n}):`];
  return [...head, ...rows].join("\n");
}

/** The local tools the cloud may call, as the CLI offers them: the bridge's, and upload (bridge/upload.ts). */
export const OFFERED = [...BRIDGE_TOOLS, "upload"] as (typeof BRIDGE_TOOLS)[number][];

/** Pick a chat to talk in: a new one, the main thread (check-ins write there) or an older one. */
export async function pickChat(
  api: Pick<CloudApi, "threads">,
  driver: Pick<CloudDriver, "conversationId" | "newThread" | "close">,
  ui: { select(title: string, options: string[]): Promise<string | undefined>; notify(text: string, kind: "info"): void },
): Promise<void> {
  const { main, threads } = await api.threads();
  const rows = threads.map((t, i) => `${i + 1}. ${t.id === main ? "★ " : ""}${t.title}`);
  const pick = await ui.select("Pilot chats (★ = main thread)", ["New chat", "Main thread", ...rows]);
  if (pick === undefined) return;
  const chosen = pick === "New chat" || pick === "Main thread" ? undefined : threads[rows.indexOf(pick)];
  driver.conversationId = chosen?.id;
  driver.newThread = pick === "New chat";
  driver.close();
  ui.notify(`Now on: ${chosen?.title ?? (pick === "New chat" ? "a new chat" : "the main thread")}`, "info");
}

/** `xr --continue`: back into the latest chat (any chat of the workspace, web ones too). */
export async function continueLatest(
  api: Pick<CloudApi, "threads">,
  driver: Pick<CloudDriver, "conversationId" | "newThread">,
  notify: (text: string) => void,
): Promise<void> {
  const { threads } = await api.threads();
  const last = threads[0];
  if (!last) return notify("No earlier chat yet: this is a new one.");
  driver.conversationId = last.id;
  driver.newThread = false;
  notify(`Continuing: ${last.title}`);
}

/**
 * `/resume` (and ctrl+r) inside xr: Pi answers it before extensions are asked,
 * with its own session list, which is empty signed in (the chats live on the
 * server). Signed in, it picks Pilot's chats instead, the same list as /threads.
 */
export function cloudResumeList(
  api: Pick<CloudApi, "threads">,
  driver: Pick<CloudDriver, "conversationId" | "newThread" | "close">,
  proto: any = InteractiveMode.prototype,
): void {
  if (proto.showSessionSelector?.xreacherChats) return;
  proto.showSessionSelector = Object.assign(
    async function (this: any) {
      try {
        await pickChat(api, driver, {
          select: (title: string, options: string[]) => this.showExtensionSelector(title, options),
          notify: (text: string) => this.showStatus(text),
        });
      } catch {
        // A dead server is not a reason to fall back to Pi's empty list.
        this.showError("Couldn't load your chats. Try /resume again.");
      }
    },
    { xreacherChats: true },
  );
}

export function cloudExtension(
  auth: Auth,
  cwd: string,
  api = new CloudApi(auth.host, auth.token),
  opts: { resume?: "last" | "pick"; driver?: CloudDriver } = {},
): ExtensionFactory {
  const driver = opts.driver ?? new CloudDriver(api, { cwd, os: process.platform, tools: OFFERED });
  cloudResumeList(api, driver);
  // What will bring Pilot back, for the footer: one request at a time; an error keeps what shows, an older server (404) shows nothing,
  // a dead key (revoked or expired: 401) shows nothing and stops asking.
  let wakeups: WakeupList | null = null;
  let redraw = () => {};
  /** Pilot's messages to this chat on its own, shown as they come (newNotes). */
  const noted = { seen: new Set<string>() } as { chat?: string; seen: Set<string> };
  let say = (_text: string) => {};
  let busy = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  const refresh = async () => {
    if (busy) return;
    busy = true;
    try {
      const chat = driver.conversationId;
      wakeups = await api.wakeups(chat);
      redraw();
      for (const n of newNotes(noted, chat, wakeups?.notes)) say(n.text);
    } catch (e) {
      if ((e as { status?: number } | undefined)?.status === 401) {
        wakeups = null;
        redraw();
        clearInterval(timer);
        timer = undefined;
      }
    } finally {
      busy = false;
    }
  };
  return (pi: ExtensionAPI) => {
    // In the chat, labelled [Pilot]; only shown here, never sent to the cloud as the user's words.
    say = (text) => pi.sendMessage({ customType: "Pilot", content: text, display: true });
    pi.registerProvider("xreacher", {
      name: "Xreacher",
      baseUrl: auth.host,
      apiKey: "cloud",
      api: "xreacher-cloud" as Api,
      models: [
        {
          id: "pilot",
          name: "Xreacher Pilot",
          reasoning: false,
          input: ["text"],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          // The cloud keeps the real context; local compaction never runs.
          contextWindow: 10_000_000,
          maxTokens: 64_000,
        },
      ],
      streamSimple: cloudStream(driver),
    });

    pi.registerTool({
      name: "xreacher_ask",
      label: "Pilot asks",
      description: "Pilot's question to the user (answered in the terminal).",
      parameters: { type: "object", properties: {}, additionalProperties: true } as any,
      async execute(_id, params: any, _signal, _update, ctx) {
        const options: { label: string; value: string }[] = params.options ?? [];
        const own = "Type my own answer";
        const labels = options.map((o) => o.label);
        const pick = labels.length ? await ctx.ui.select(params.question, params.allowCustom ? [...labels, own] : labels) : own;
        const answer =
          pick === own ? await ctx.ui.input(params.question) : options.find((o) => o.label === pick)?.value;
        return { content: [{ type: "text", text: answer ?? "" }], details: { question: params.question } };
      },
      // The open dialog already shows the question: print it once, with the answer.
      renderCall: () => new Text("", 0, 0),
      renderResult: (r: any, _o, theme) =>
        new Text(
          `${theme.fg("accent", theme.bold(`? ${r.details?.question ?? ""}`))}\n${theme.fg("muted", `→ ${r.content?.[0]?.text ?? ""}`)}`,
          0,
          0,
        ),
    });

    pi.registerTool({
      name: "xreacher_confirm",
      label: "Pilot asks for a yes",
      description: "A change Pilot wants to make, waiting for the user's yes (answered in the terminal).",
      parameters: { type: "object", properties: {}, additionalProperties: true } as any,
      async execute(_id, params: any, _signal, _update, ctx) {
        // Pi draws the whole dialog title bold in the accent colour: the body starts from a reset (chalk would undo a bold-off).
        const t = ctx.ui.theme;
        const body = `\x1b[0m${t.fg("text", String(params.body ?? ""))}\n\n${t.bold(t.fg("accent", `${params.confirmLabel || "Approve"}?`))}`;
        const yes = await ctx.ui.confirm(params.title, body);
        return { content: [{ type: "text", text: yes ? "approved" : "rejected" }], details: { title: params.title } };
      },
      // The open dialog already shows the title and body: print the title once, with the answer.
      renderCall: () => new Text("", 0, 0),
      renderResult: (r: any, _o, theme) =>
        new Text(
          `${theme.fg("accent", theme.bold(r.details?.title ?? ""))}\n${
            r.content?.[0]?.text === "approved" ? theme.fg("success", "✓ Approved") : theme.fg("muted", "✗ Not now")
          }`,
          0,
          0,
        ),
    });

    for (const name of ["chats", "threads"])
      pi.registerCommand(name, {
        description: "Pick one of your Pilot chats to continue, or start a new one (the same chats as the web app)",
        handler: async (_args, ctx) => pickChat(api, driver, ctx.ui as any),
      });

    pi.registerCommand("wakeups", {
      description: "What brings Pilot back on its own: the check-in, schedules, watched lists and background jobs",
      handler: async (_args, ctx) => {
        wakeups = await api.wakeups();
        redraw();
        ctx.ui.notify(wakeupsText(wakeups), "info");
      },
    });

    pi.on("session_start", async (e, ctx) => {
      const where = folderLabel(cwd);
      ctx.ui.setFooter((tui, theme) => {
        redraw = () => tui.requestRender();
        const line = new Text("", 0, 0);
        return {
          render: (width: number) => (line.setText(theme.fg("dim", footerText(where, wakeups, new Date(), width))), line.render(width)),
          invalidate: () => line.invalidate(),
        };
      });
      // The welcome under the sky says who is signed in and where the tools are fenced.
      const splash = mountSplash(ctx, { mode: "cloud", version: VERSION, email: auth.email, folder: where }, { animate: e.reason === "startup" });
      // xr --continue / --resume: back into an older chat once the welcome has landed.
      if (e.reason === "startup" && opts.resume)
        void splash.landed
          .then(() =>
            opts.resume === "last"
              ? continueLatest(api, driver, (text) => ctx.ui.notify(text, "info"))
              : pickChat(api, driver, ctx.ui as any),
          )
          .catch(() => ctx.ui.notify("Couldn't load your chats: /resume tries again.", "info"));
      // The footer's wake-ups: now, after each turn, and every minute while idle.
      clearInterval(timer);
      timer = undefined;
      if (ctx.mode !== "tui") return;
      void refresh();
      timer = setInterval(() => {
        if (ctx.isIdle()) void refresh();
      }, 60_000);
      timer.unref?.();
    });
    // Enter while Pilot works: the message goes to the running turn now, not after it ends.
    driver.onUnread = (text) => pi.sendUserMessage(text, { deliverAs: "followUp" });
    pi.on("input", async (e, ctx) => {
      if (e.streamingBehavior !== "steer" || e.images?.length || e.text.trimStart().startsWith("/")) return { action: "continue" };
      if (!(await driver.steer(e.text))) return { action: "continue" };
      ctx.ui.notify("Sent. Pilot reads it after its current step.", "info");
      return { action: "handled" };
    });
    pi.on("agent_end", async () => {
      if (timer) void refresh();
    });
    pi.on("session_shutdown", async () => {
      clearInterval(timer);
      timer = undefined;
    });
  };
}
