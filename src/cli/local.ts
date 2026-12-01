import { spawnSync } from "node:child_process";

import type { ExtensionAPI, ExtensionContext, ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { matchesKey, Text, type KeyId } from "@earendil-works/pi-tui";

import { readAuth } from "./auth.js";
import { choice, folderLabel, mountSplash, type Splash, VERSION } from "./splash.js";

/**
 * Logged out: Pi on the user's own model key, with general tools (Pi's file and
 * shell tools in this folder, web fetch). Leads, enrichment and sending live in
 * Xreacher: those tools only say how to get them.
 */

/** Set while a local session runs: /login's "Xreacher account" signs in the way the first-run choice does. */
export const xreacherSignIn: { start?: () => void } = {};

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

/** "claude-sonnet-4-5 (anthropic)", or "" while Pi has no usable model. */
const modelLabel = (model: { provider: string; id: string } | undefined): string =>
  model?.id && model.id !== "unknown" ? `${model.id} (${model.provider})` : "";

const NO_GPT = "Xreacher Pilot doesn't run on GPT models. Pick another with /model (for example Claude, or any OpenRouter model that isn't GPT).";

/** Pi's footer has nothing to say without a model (0.0%/0, unknown): the folder and the mode instead. */
function footer(ctx: ExtensionContext, model: string): void {
  if (model) return ctx.ui.setFooter(undefined);
  const where = folderLabel(ctx.cwd);
  ctx.ui.setFooter((_tui, theme) => new Text(theme.fg("dim", `${where}  ·  Xreacher Pilot (local, no model yet)`), 0, 0));
}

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
    let splash: Splash | undefined;
    let signIn = false;
    pi.on("session_start", async (e, ctx) => {
      // First run (local mode means no account): no model yet either. Once a model is set, the question stops by itself.
      const ask = e.reason === "startup" && ctx.mode === "tui" && !modelLabel(ctx.model);
      // The welcome under the sky says local mode, the model and how to get leads (just its top line while the choice is open).
      splash = mountSplash(ctx, { mode: "local", version: VERSION, model: modelLabel(ctx.model), folder: folderLabel(ctx.cwd), choosing: ask }, { animate: e.reason === "startup" });
      if (ctx.mode === "tui") footer(ctx, modelLabel(ctx.model));
      if (isGpt(ctx.model)) ctx.ui.notify(NO_GPT, "warning");
      xreacherSignIn.start = () => {
        signIn = true;
        ctx.shutdown();
      };
      if (!ask) return;
      const { paint, landed } = splash;
      void landed
        .then(() => new Promise((r) => setTimeout(r, 200)))
        .then(() =>
          ctx.ui.custom<number | undefined>((tui, _theme, _kb, done) => {
            let sel = 0;
            return {
              render: (width: number) => ["", ...choice(width, sel, paint)],
              invalidate() {},
              handleInput(data: string) {
                if (["up", "down", "k", "j"].some((k) => matchesKey(data, k as KeyId))) (sel = 1 - sel), tui.requestRender();
                else if (matchesKey(data, "enter")) done(sel);
                else if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c")) done(undefined);
                else if (matchesKey(data, "ctrl+d")) done(2);
              },
            };
          }),
        )
        .then((pick) => {
          splash?.update({ choosing: false });
          if (pick === 0 || pick === 2) {
            // Pi stops the TUI and gives the terminal back, then session_shutdown signs in (or not: ctrl+d quits).
            signIn = pick === 0;
            ctx.shutdown();
          } else if (pick === 1) ctx.ui.notify("Local mode. Add a key with /login, or pick a model with /model.", "info");
        })
        .catch(() => {});
    });
    pi.on("session_shutdown", async () => {
      if (!signIn) return;
      const [cli, ...args] = process.argv.slice(1);
      // A clean screen for the sign-in (Pi leaves its last frame), which then skips "run xr".
      if (process.stdout.isTTY) process.stdout.write("\x1b[2J\x1b[H");
      const login = spawnSync(process.execPath, [cli, "login"], { stdio: "inherit", env: { ...process.env, XR_CHAINED: "1" } });
      // Signed in: straight into the cloud session (the splash replays short).
      if (readAuth()) spawnSync(process.execPath, [cli, ...args], { stdio: "inherit" });
      else process.exit(login.status || 1); // Pi would exit 0 after this
    });
    pi.on("model_select", async (e, ctx) => {
      splash?.update({ model: modelLabel(e.model) });
      if (ctx.mode === "tui") footer(ctx, modelLabel(e.model));
      if (isGpt(e.model)) ctx.ui.notify(NO_GPT, "warning");
    });
    pi.on("input", async (_e, ctx) => {
      if (!isGpt(ctx.model)) return { action: "continue" };
      ctx.ui.notify(NO_GPT, "error");
      return { action: "handled" };
    });
  };
}
