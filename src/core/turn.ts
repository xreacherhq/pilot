/**
 * One run of a session, driven from outside Pi's loop: how it starts, the
 * step cap, a stop or a restart between two steps, the next model when one
 * fails, and what is left when it ends. Pi runs the model and the tools; this
 * decides whether the run goes on.
 *
 * No rules live here. The host says what counts as stopping (a budget, a
 * user's Stop, a deploy) through the options, and what to say afterwards.
 */
import {
  switchModel,
  type PiEntry,
  type PiModel,
  type PiSession,
  type ThinkingLevel,
} from "./session.js";

/** The words of a message, without its tool calls and thinking. */
export const textOf = (m: any): string =>
  ((m?.content ?? []) as any[])
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("");

export const lastAssistant = (messages: readonly any[]): any =>
  [...messages].reverse().find((m) => m.role === "assistant");

/**
 * A model that stopped after thinking and sent that thinking as its answer:
 * no tool call, and its words are exactly its reasoning. Seen with a fast
 * model at high effort; taken as a reply it ends a chat with a plan and a job
 * with a half-done report. Short answers ("Done.") can match their thought
 * word for word, so only a long one counts.
 */
export const thoughtOnly = (m: any): boolean => {
  const blocks = (m?.content ?? []) as any[];
  if (blocks.some((b) => b.type === "toolCall")) return false;
  const text = textOf(m).trim();
  const thought = blocks
    .filter((b) => b.type === "thinking")
    .map((b) => String(b.thinking ?? ""))
    .join("")
    .trim();
  return text.length > 200 && text === thought;
};

/** A message of the host's own in the transcript (a note to the model, not the user's words). */
export const customMessage = (
  customType: string,
  content: string,
  display = false
) => ({
  role: "custom",
  customType,
  content,
  display,
  timestamp: Date.now(),
});
export type CustomMessage = ReturnType<typeof customMessage>;

/** What one model call used: every token sent (cached or not), the tokens written, and its price. */
export type CallUsage = {
  promptTokens: number;
  completionTokens: number;
  cost: number;
};

/** The usage of an assistant message, as Pi reports it. */
export const usageOf = (m: any): CallUsage => ({
  promptTokens:
    (m?.usage?.input ?? 0) +
    (m?.usage?.cacheRead ?? 0) +
    (m?.usage?.cacheWrite ?? 0),
  completionTokens: m?.usage?.output ?? 0,
  cost: m?.usage?.cost?.total ?? 0,
});

/**
 * Results for the tool calls of the last assistant message that never got
 * one: the process stopped while they ran. `held` are the calls that wait on
 * the user (they have their own result); `text` is what the model reads for
 * the rest. Without these a rebuilt session would refuse to run.
 */
export function unfinishedResults(
  entries: PiEntry[],
  held: Iterable<string>,
  text: string
): any[] {
  const messages = entries
    .filter((e: any) => e.type === "message")
    .map((e: any) => e.message);
  const last = messages.findLastIndex((m: any) => m.role === "assistant");
  if (last < 0) return [];
  const done = new Set(
    messages
      .slice(last + 1)
      .filter((m: any) => m.role === "toolResult")
      .map((m: any) => m.toolCallId)
  );
  const waiting = new Set(held);
  return ((messages[last].content ?? []) as any[])
    .filter(
      (b) => b.type === "toolCall" && !done.has(b.id) && !waiting.has(b.id)
    )
    .map((b) => ({
      role: "toolResult",
      toolCallId: b.id,
      toolName: b.name,
      content: [{ type: "text", text }],
      isError: true,
      timestamp: Date.now(),
    }));
}

/** A model of the chain and the thinking level it runs at. */
export type Rung = { model: PiModel; level: ThinkingLevel };

/** How a run starts: the user's words, or a message of the host's (`run: false` only records it). */
export type TurnStart =
  | { prompt: string }
  | { message: CustomMessage; run: boolean };

export type DriveOptions = {
  /** The models to try, best first. The session is already on `chain[at]`. */
  chain: Rung[];
  at?: number;
  /** Null: nothing to start (the run was stopped before its first step). */
  start: TurnStart | null;
  /** Steps (model calls) a run may take before it ends with work left. */
  maxSteps: number;
  /** The tool results of a step already end the run (a call that waits on the user): no check after it. */
  ends?: (toolResults: any[]) => boolean;
  /** Checked after each step with tool results: true ends the run here. */
  stop?: () => boolean;
  /** The process is about to restart: the run ends after this step, with work left. */
  restarting?: () => boolean;
  /**
   * Between two steps, when the run would go on: "end" stops it, a number
   * moves it to that rung of the chain (only ever forward).
   */
  between?: () => Promise<"end" | number | void> | "end" | number | void;
  /** The caller's Stop was pressed: no other model is tried. */
  aborted?: () => boolean;
  /** The rung that takes over when the one at `at` failed (default: the next). Below 0 or past the end: none. */
  fallback?: (at: number) => number;
  /** What the next model reads when it takes over. */
  retry: () => CustomMessage;
};

export type DriveResult = {
  /** Model calls made. */
  steps: number;
  /** It ended with work left: out of steps, or cut by a restart. */
  outOf: "steps" | "restart" | null;
  /** The last assistant message when every model failed or only thought; else null. */
  failed: any | null;
  /** The rung it ended on. */
  at: number;
};

/**
 * Runs the session once. Its hook on the end of each step stays on the
 * session afterwards, so a later run on it (a wrap-up) is held to the same
 * cap and stop.
 */
export async function driveTurn(
  session: PiSession,
  opts: DriveOptions
): Promise<DriveResult> {
  const { chain } = opts;
  let at = opts.at ?? 0;
  let steps = 0;
  let outOf: DriveResult["outOf"] = null;

  const agent = session.agent as any;
  const inner = agent.finishTurn;
  agent.finishTurn = async (t: any, signal: any) => {
    const decision = (await inner?.(t, signal)) || undefined;
    steps += 1;
    if (decision?.action === "end" || !t.toolResults.length) return decision;
    if (opts.ends?.(t.toolResults)) return decision;
    if (opts.stop?.()) return { action: "end" };
    const restarting = Boolean(opts.restarting?.());
    if (steps >= opts.maxSteps || restarting) {
      outOf = restarting ? "restart" : "steps";
      return { action: "end" };
    }
    const next = await opts.between?.();
    if (next === "end") return { action: "end" };
    if (typeof next === "number" && next > at) {
      at = next;
      await switchModel(session, chain[at].model, chain[at].level);
    }
    return decision;
  };

  const ranOut = () => {
    const last = lastAssistant(session.messages);
    return last?.stopReason === "error" || thoughtOnly(last) ? last : null;
  };

  const { start } = opts;
  if (!start) return { steps, outOf, failed: null, at };
  if ("message" in start && !start.run) {
    await session.sendCustomMessage(start.message as any);
    return { steps, outOf, failed: null, at };
  }
  if ("prompt" in start)
    await session.prompt(start.prompt, { expandPromptTemplates: false });
  else
    await session.sendCustomMessage(start.message as any, {
      triggerTurn: true,
    });

  // The model failed or only thought: the next one of the chain takes over.
  while (ranOut() && !opts.aborted?.()) {
    const next = opts.fallback ? opts.fallback(at) : at + 1;
    if (next < 0 || next >= chain.length) break;
    at = next;
    await switchModel(session, chain[at].model, chain[at].level);
    await session.sendCustomMessage(opts.retry() as any, {
      triggerTurn: true,
    });
  }
  return { steps, outOf, failed: ranOut(), at };
}

/** One more answer without tools: what a run that ended with work left says last. */
export async function wordsOnly(
  session: PiSession,
  message: CustomMessage
): Promise<void> {
  session.setActiveToolsByName([]);
  await session.sendCustomMessage(message as any, { triggerTurn: true });
}
