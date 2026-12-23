import { spawnSync } from "node:child_process";

import type { ExtensionAPI, ExtensionContext, ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { matchesKey, Text, type KeyId } from "@earendil-works/pi-tui";

import { startSender } from "../free/outbox.js";
import { ACCOUNT_STUB, asText, FREE_TOOLS } from "../free/tools.js";
import { readAuth } from "./auth.js";
import { choice, folderLabel, mountSplash, type Splash, VERSION } from "./splash.js";

/**
 * Logged out: Pi on the user's own model (any key, or a ChatGPT/Claude plan Pi signs in to),
 * with Pi's file and shell tools in this folder and Pilot's free outbound toolkit (src/free):
 * lead finding, research, email finding, sending from the user's mailboxes, replies, booking.
 */

/** Set while a local session runs: /login's "Xreacher account" signs in the way the first-run choice does. */
export const xreacherSignIn: { start?: () => void } = {};

export { pageText, webFetch } from "../free/web.js";

/** "claude-sonnet-4-5 (anthropic)", or "" while Pi has no usable model. */
const modelLabel = (model: { provider: string; id: string } | undefined): string =>
  model?.id && model.id !== "unknown" ? `${model.id} (${model.provider})` : "";

/** Pi's footer has nothing to say without a model (0.0%/0, unknown): the folder and the mode instead. */
function footer(ctx: ExtensionContext, model: string): void {
  if (model) return ctx.ui.setFooter(undefined);
  const where = folderLabel(ctx.cwd);
  ctx.ui.setFooter((_tui, theme) => new Text(theme.fg("dim", `${where}  ·  Xreacher Pilot (local, no model yet)`), 0, 0));
}

/** `first`: the message xr try / xr play start with. It goes out once a model is there: at the start, or when one is picked. */
export function localExtension(first?: string): ExtensionFactory {
  return (pi: ExtensionAPI) => {
    let pending = first;
    const sendFirst = () => {
      if (pending) pi.sendUserMessage(pending);
      pending = undefined;
    };
    // Logged out here, so the account part is the one tool that says how to sign in.
    for (const t of [...FREE_TOOLS, ACCOUNT_STUB])
      pi.registerTool({
        name: t.name,
        label: t.name.replace(/_/g, " "),
        description: t.description,
        parameters: t.schema as any,
        async execute(_id, params) {
          return { content: [{ type: "text", text: asText(await t.run(params ?? {})) }], details: {} };
        },
      });
    startSender();
    let splash: Splash | undefined;
    let signIn = false;
    pi.on("session_start", async (e, ctx) => {
      // First run (local mode means no account): no model yet either. Once a model is set, the question stops by itself.
      const ask = e.reason === "startup" && ctx.mode === "tui" && !modelLabel(ctx.model);
      // The welcome under the sky says local mode, the model and how to get leads (just its top line while the choice is open).
      splash = mountSplash(ctx, { mode: "local", version: VERSION, model: modelLabel(ctx.model), folder: folderLabel(ctx.cwd), choosing: ask }, { animate: e.reason === "startup" });
      if (ctx.mode === "tui") footer(ctx, modelLabel(ctx.model));
      xreacherSignIn.start = () => {
        signIn = true;
        ctx.shutdown();
      };
      if (e.reason === "startup" && modelLabel(ctx.model)) sendFirst();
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
          } else if (pick === 1) ctx.ui.notify(`Local mode. Add a key with /login, or pick a model with /model.${pending ? " Then Pilot starts on what you asked." : ""}`, "info");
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
      if (modelLabel(e.model)) sendFirst();
      if (ctx.mode === "tui") footer(ctx, modelLabel(e.model));
    });
  };
}
