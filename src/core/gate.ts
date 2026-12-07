/**
 * The ask-or-run decision, as one Pi extension: `decide` sees every tool call
 * before it runs and lets it run, or blocks it with what the model reads
 * instead. The rules themselves (what needs a yes, what a user switched off)
 * are the host's.
 *
 * A call that waits on the user is blocked with `terminate`, which ends the
 * run without another request. Pi ends a run only when every call of the
 * batch terminates, so `before` and `after` give the rest of the batch: a
 * host holds those too, or ends the run after the ones that still ran.
 */
import type { PiExtension } from "./session.js";

/** Another tool call of the assistant message being run. */
export type BatchCall = { id: string; name: string; arguments?: any };

export type GatedCall = {
  id: string;
  name: string;
  args: any;
  /** The calls of the same batch before this one, and after it. */
  before: BatchCall[];
  after: BatchCall[];
};

/** Nothing: the call runs. Blocked: `reason` is its result. */
export type GateVerdict =
  | undefined
  | void
  | { block: boolean; reason: string; terminate?: boolean };

export function toolGate(
  decide: (call: GatedCall) => GateVerdict | Promise<GateVerdict>
): PiExtension {
  return ((pi: any) => {
    pi.on("tool_call", async (event: any, ctx: any) => {
      const id: string = event.toolCallId;
      return decide({
        id,
        name: event.toolName,
        args: event.input ?? {},
        ...batchOf(ctx, id),
      });
    });
  }) as PiExtension;
}

/** The other tool calls of the assistant message being run, before and after this one. */
export function batchOf(
  ctx: any,
  id: string
): { before: BatchCall[]; after: BatchCall[] } {
  const branch: any[] = ctx?.sessionManager?.getBranch?.() ?? [];
  const last = branch.findLast(
    (e) => e.type === "message" && e.message?.role === "assistant"
  )?.message;
  const calls = ((last?.content ?? []) as any[]).filter(
    (b) => b.type === "toolCall"
  ) as BatchCall[];
  const at = calls.findIndex((c) => c.id === id);
  return at < 0
    ? { before: [], after: [] }
    : { before: calls.slice(0, at), after: calls.slice(at + 1) };
}
