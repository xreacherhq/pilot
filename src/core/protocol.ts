/**
 * The wire between the CLI and the Xreacher cloud (docs/protocol.md).
 * Plain HTTPS: a turn is one POST answered as an NDJSON stream; a local tool
 * call the cloud asks for arrives in that stream, and its result is POSTed back.
 */

export const BRIDGE_TOOLS = ["ls", "read", "write", "edit", "bash", "aliasmode", "local_browser"] as const;
export type BridgeTool = (typeof BRIDGE_TOOLS)[number];

/** POST /api/pilot/cli/turn */
export type TurnRequest = {
  /** The chat. Omitted: the workspace's main thread, or a new chat with newThread. */
  conversationId?: string;
  /** Without a conversationId: start a new chat (each xr start does, so two terminals never share one). */
  newThread?: boolean;
  message?: string;
  /** Answers to Pilot's questions, by question id. */
  answers?: Record<string, string>;
  /** A yes or no to a change Pilot asked to make. */
  approval?: { id: string; decision: "approved" | "rejected" };
  /** This CLI is open in `cwd` and runs these local tools for the cloud. */
  bridge?: { cwd: string; os: string; tools: BridgeTool[] };
};

/** One line of the turn's stream. */
export type CloudEvent =
  | { type: "ping" }
  | { type: "text"; delta: string }
  | { type: "tool"; id: string; title: string; status: string; result?: string }
  | {
      type: "ask";
      id: string;
      question: string;
      options: { label: string; value: string }[];
      allowCustom: boolean;
    }
  | {
      type: "confirm";
      approvalId: string;
      title: string;
      body: string;
      confirmLabel: string;
      danger?: boolean;
    }
  | { type: "bridge"; id: string; tool: BridgeTool; args: Record<string, unknown> }
  | { type: "notice"; text: string }
  /** A message sent with steer() while the turn ran: Pilot has just read it. */
  | { type: "steered"; id: string; text: string }
  /** The turn's chat, as soon as the cloud knows it. */
  | { type: "thread"; conversationId: string }
  /** The turn ended with work left (Pilot restarted, a request's time ran out): send a turn with no message after `afterMs`. */
  | { type: "resume"; afterMs: number }
  | { type: "error"; message: string }
  | { type: "done"; conversationId?: string };

/** POST /api/pilot/cli/bridge */
export type BridgeResult = { id: string; text: string; isError?: boolean };

/** GET /api/pilot/cli/threads */
export type ThreadList = {
  main: string | null;
  threads: { id: string; title: string; updatedAt: string | null }[];
};

/** GET /api/pilot/cli/wakeups: what will bring Pilot back without the user writing (check-in, schedules, watched lists, jobs). */
export type WakeupList = {
  items: { kind: string; title: string; next: string | null; detail: string }[];
  /** The soonest `next`, or null. */
  next: string | null;
  count: number;
  /** Why the check-in and schedules don't run now ("paused", "off", "pro", "over_cap"); then no `next` is given. Null when they run. */
  off?: string | null;
  /** Asked with a chat: the newest messages Pilot wrote into it on its own (a job's report, a list that is in). */
  notes?: { id: string; text: string }[];
};

/** GET /api/pilot/cli/skills: the workspace's own skills; "/name" in a message runs one. */
export type SkillList = { skills: { name: string; description: string }[] };

/** The lines of an NDJSON body, parsed. Blank and broken lines are skipped. */
export async function* readNdjson(body: ReadableStream<Uint8Array>): AsyncGenerator<CloudEvent> {
  const decoder = new TextDecoder();
  let buffer = "";
  const parse = (line: string) => {
    try {
      return line.trim() ? (JSON.parse(line) as CloudEvent) : null;
    } catch {
      return null;
    }
  };
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    let at: number;
    while ((at = buffer.indexOf("\n")) >= 0) {
      const event = parse(buffer.slice(0, at));
      buffer = buffer.slice(at + 1);
      if (event) yield event;
    }
  }
  const last = parse(buffer + decoder.decode());
  if (last) yield last;
}

/** A logged-in CLI's way to the cloud. */
export class CloudApi {
  constructor(
    readonly host: string,
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async call(path: string, init: RequestInit, ignore?: number): Promise<Response> {
    const res = await this.fetchImpl(`${this.host}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.token}` },
    });
    if (!res.ok && res.status !== ignore) {
      const body: any = await res.json().catch(() => ({}));
      const said = res.status === 401 ? "Your login expired. Run xr login." : body.error || `Xreacher answered ${res.status}`;
      throw Object.assign(new Error(said), { status: res.status });
    }
    return res;
  }

  async turn(req: TurnRequest, signal?: AbortSignal): Promise<AsyncGenerator<CloudEvent>> {
    const res = await this.call("/api/pilot/cli/turn", { method: "POST", body: JSON.stringify(req), signal });
    if (!res.body) throw new Error("Xreacher sent no stream");
    return readNdjson(res.body);
  }

  /** A 404 means the cloud stopped waiting for this call (it took too long): the turn reads on. */
  async bridge(result: BridgeResult): Promise<void> {
    await this.call("/api/pilot/cli/bridge", { method: "POST", body: JSON.stringify(result) }, 404);
  }

  /**
   * A message for the turn running on this chat: Pilot reads it after its
   * current step and says so with `steered`. False when no turn runs there
   * (or the server is older: 404): send it as a turn instead.
   */
  async steer(req: { conversationId: string; id: string; text: string }): Promise<boolean> {
    const res = await this.call("/api/pilot/cli/steer", { method: "POST", body: JSON.stringify(req) }, 404);
    if (res.status === 404) return false;
    return Boolean(((await res.json().catch(() => ({}))) as { queued?: boolean }).queued);
  }

  async threads(): Promise<ThreadList> {
    return (await this.call("/api/pilot/cli/threads", { method: "GET" })).json() as Promise<ThreadList>;
  }

  /** null from a server that doesn't have it yet (404). */
  async skills(): Promise<SkillList | null> {
    const res = await this.call("/api/pilot/cli/skills", { method: "GET" }, 404);
    return res.status === 404 ? null : (res.json() as Promise<SkillList>);
  }

  /** null from a server that doesn't have it yet (404). */
  async wakeups(chat?: string): Promise<WakeupList | null> {
    const query = chat ? `?chat=${encodeURIComponent(chat)}` : "";
    const res = await this.call(`/api/pilot/cli/wakeups${query}`, { method: "GET" }, 404);
    return res.status === 404 ? null : (res.json() as Promise<WakeupList>);
  }
}
