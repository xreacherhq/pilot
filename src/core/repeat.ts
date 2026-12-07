/**
 * Stops the model busy-polling a long-running job.
 *
 * Seen live: an agent called the same status tool nine times in a row with
 * identical arguments, narrating "let me poll again" each time, and never got
 * to the next part of its work. The job took a minute or two; the model has
 * no way to sleep, so left alone it spends the whole step budget polling.
 *
 * This is deterministic rather than prompt-only: guidance helps, but a counter
 * cannot be talked out of.
 *
 * Scope is ONE turn: a fresh guard per request. Repeating a call in a later
 * turn is legitimate: by then real time has passed and the user asked for it.
 */

/** Identical calls allowed per turn before the third is refused. */
export const REPEAT_LIMIT = 2;

/** How the identical calls before this one ended, when they failed. */
export type RepeatFailure = { times: number; error: string };

export type RepeatGuard = {
  /** Records a call and returns how many times it has now been made this turn. */
  record(name: string, args: unknown): number;
  /** Notes how a call that ran ended: a refusal then says a failure is a failure, not a job still running. */
  ended(name: string, args: unknown, ok: boolean, summary?: string): void;
  /** Set when the last identical call that ran failed. */
  failure(name: string, args: unknown): RepeatFailure | undefined;
};

/** Stable key: the model reordering its JSON must not defeat the guard. */
function callKey(name: string, args: unknown): string {
  const a =
    args && typeof args === "object" ? (args as Record<string, unknown>) : {};
  const stable = Object.keys(a)
    .sort()
    .map((k) => `${k}=${JSON.stringify(a[k])}`)
    .join("&");
  return `${name}(${stable})`;
}

export function createRepeatGuard(): RepeatGuard {
  const counts = new Map<string, number>();
  const failures = new Map<string, RepeatFailure>();
  return {
    record(name, args) {
      const key = callKey(name, args);
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      return next;
    },
    ended(name, args, ok, summary) {
      const key = callKey(name, args);
      if (ok) failures.delete(key);
      else
        failures.set(key, {
          times: (failures.get(key)?.times ?? 0) + 1,
          error: String(summary ?? "").slice(0, 600),
        });
    },
    failure: (name, args) => failures.get(callKey(name, args)),
  };
}

/**
 * The result fed back in place of the refused call. Phrased as an instruction
 * because the model reads it. A call that kept failing gets its error back and
 * is told to change something (it used to hear "the job is still running" and
 * told the user so); a poll must hand control back rather than try a
 * variation of the same poll.
 */
export function repeatBlockResult(
  name: string,
  count: number,
  failed?: RepeatFailure
) {
  if (failed)
    return {
      ok: false,
      summary:
        `Refused: ${name} failed ${failed.times} time${failed.times === 1 ? "" : "s"} this turn with these same ` +
        `arguments, and the same call fails the same way. Its error: ${failed.error || "(none given)"} ` +
        `Nothing is running or pending: the call did not go through. Read the error and change ` +
        `the arguments or the approach (the tool's parameters, another tool). If you can't get ` +
        `past it, tell the user what the error says.`,
    };
  return {
    ok: false,
    summary:
      `Refused: you have already called ${name} ${count} times this turn with the ` +
      `same arguments, and the result has not changed. Stop polling — do NOT call ` +
      `it again, and do not retry it with slightly different arguments. Tell the ` +
      `user plainly that the job is still running, say what you already know from ` +
      `the last result, and ask them to tell you when to check again. Then continue ` +
      `with any work that does not depend on this job.`,
  };
}
