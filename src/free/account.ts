import { readAuth } from "../cli/auth.js";

/**
 * Signed in (`xr login`, free, no card), the free toolkit reaches Xreacher's own tools
 * through its MCP endpoint with the same key: the lead databases, email checks, the data network
 * (Google Maps businesses, funding rounds) and company search by tech.
 */

export const NEEDS_ACCOUNT = "This needs a free Xreacher account (no card): run `xr login` in a terminal, then try again.";

export const signedIn = () => !!readAuth();

/** One tool call on xreacher.com's MCP endpoint, as the signed-in user; the tool's text back. */
export async function callXreacher(tool: string, args: Record<string, unknown>, f: typeof fetch = fetch): Promise<string> {
  const auth = readAuth();
  if (!auth) throw new Error(NEEDS_ACCOUNT);
  const res = await f(`${auth.host}/api/mcp`, {
    method: "POST",
    signal: AbortSignal.timeout(180_000),
    headers: {
      Authorization: `Bearer ${auth.token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2025-06-18",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } }),
  });
  const text = await res.text();
  if (res.status === 401) throw new Error("Your Xreacher login has expired or was revoked: run `xr login` again.");
  if (res.status === 429) throw new Error("Xreacher is rate-limiting this key for a minute. Try again shortly.");
  if (!res.ok) throw new Error(`Xreacher answered HTTP ${res.status}: ${text.slice(0, 200)}`);
  // JSON, or server-sent events whose data lines carry the JSON-RPC answer.
  const body = res.headers.get("content-type")?.includes("text/event-stream")
    ? text.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).filter(Boolean).pop() ?? "{}"
    : text;
  const msg = JSON.parse(body);
  if (msg.error) throw new Error(msg.error.message || "Xreacher refused the call.");
  const out = (msg.result?.content ?? []).map((c: any) => c.text ?? "").join("\n");
  if (msg.result?.isError) throw new Error(out || "The Xreacher tool failed.");
  return out;
}
