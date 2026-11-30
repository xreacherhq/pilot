import type { ExtensionAPI, ExtensionFactory } from "@earendil-works/pi-coding-agent";

/**
 * Logged out: Pi on the user's own model key, with general tools (Pi's file and
 * shell tools in this folder, web fetch). Leads, enrichment and sending live in
 * Xreacher: those tools only say how to get them.
 */

export const NEEDS_ACCOUNT = "This needs a free Xreacher account: run `xr login` in your terminal (free, no card), then start xr again.";

/** The account tools, as the logged-out model sees them. */
const ACCOUNT_TOOLS = [
  ["find_leads", "Find leads (people or companies) on X, LinkedIn or Telegram from Xreacher's lead database."],
  ["enrich_leads", "Find emails, LinkedIn or X profiles for a list of leads."],
  ["send_messages", "Send DMs, connection requests or emails to leads from the user's accounts."],
] as const;

const MAX_CHARS = 40_000;

/** A page as text: scripts, styles and tags out, whitespace folded. */
export function pageText(body: string, contentType: string): string {
  if (!/html/i.test(contentType)) return body.slice(0, MAX_CHARS);
  return body
    .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_CHARS);
}

export async function webFetch(url: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  if (!/^https?:\/\//i.test(url)) throw new Error("Only http(s) links can be fetched.");
  const res = await fetchImpl(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(20_000),
    headers: { "User-Agent": "xreacher-pilot-cli" },
  });
  const text = pageText(await res.text(), res.headers.get("content-type") || "");
  return res.ok ? text : `HTTP ${res.status}\n${text}`;
}

/** OpenAI's GPT models, on any provider (the owner's rule: never GPT). */
export const isGpt = (model: { provider: string; id: string } | undefined): boolean =>
  !!model && (/^(openai|azure|openai-codex)$/.test(model.provider) || /(^|\/)(chat)?gpt|(^|\/)o\d(-|$)/i.test(model.id));

const NO_GPT = "Xreacher Pilot doesn't run on GPT models. Pick another with /model (for example Claude, or any OpenRouter model that isn't GPT).";

export function localExtension(): ExtensionFactory {
  return (pi: ExtensionAPI) => {
    pi.registerTool({
      name: "web_fetch",
      label: "Web fetch",
      description: "Fetch a web page or file over http(s) and return it as text.",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] } as any,
      async execute(_id, params) {
        const text = await webFetch(String((params as any).url));
        return { content: [{ type: "text", text }], details: {} };
      },
    });
    for (const [name, description] of ACCOUNT_TOOLS) {
      pi.registerTool({
        name,
        label: name.replace(/_/g, " "),
        description: `${description} Needs a free Xreacher account.`,
        parameters: { type: "object", properties: {}, additionalProperties: true } as any,
        async execute() {
          return { content: [{ type: "text", text: NEEDS_ACCOUNT }], details: {} };
        },
      });
    }
    pi.on("session_start", async (_e, ctx) => {
      ctx.ui.notify("Xreacher Pilot, local mode: your own model key, tools in this folder. Run `xr login` for leads and sending.", "info");
      if (isGpt(ctx.model)) ctx.ui.notify(NO_GPT, "warning");
    });
    pi.on("model_select", async (e, ctx) => {
      if (isGpt(e.model)) ctx.ui.notify(NO_GPT, "warning");
    });
    pi.on("input", async (_e, ctx) => {
      if (!isGpt(ctx.model)) return { action: "continue" };
      ctx.ui.notify(NO_GPT, "error");
      return { action: "handled" };
    });
  };
}
