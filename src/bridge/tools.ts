import { createBashTool, type ExtensionAPI, type ExtensionFactory } from "@earendil-works/pi-coding-agent";

import { aliasmode, type AliasModeArgs } from "./aliasmode.js";
import { Fence, scrubEnv } from "./fence.js";

/** The file tools whose `path` the fence checks. */
const FILE_TOOLS = new Set(["read", "write", "edit", "ls", "grep", "find"]);

/**
 * The local tools, fenced to the start folder: Pi's own read/write/edit/ls/bash
 * (bash with the secrets taken out of its environment) plus AliasMode. The same
 * in both modes: the user's own model runs them logged out, the cloud asks for
 * them logged in (as bridge calls).
 */
export function bridgeExtension(fence: Fence): ExtensionFactory {
  return (pi: ExtensionAPI) => {
    const bash = createBashTool(fence.root, {
      spawnHook: ({ command, cwd, env }) => ({ command, cwd, env: scrubEnv(env) }),
    });
    pi.registerTool({ ...bash, execute: (id, params, signal, onUpdate) => bash.execute(id, params, signal, onUpdate) });

    pi.registerTool({
      name: "aliasmode",
      label: "AliasMode",
      description:
        "The user's AliasMode browser profiles on this computer. op list_profiles (optional search by name), or open_profile with profileId.",
      parameters: {
        type: "object",
        properties: {
          op: { type: "string", enum: ["list_profiles", "open_profile"] },
          search: { type: "string" },
          profileId: { type: "string" },
        },
        required: ["op"],
      } as any,
      async execute(_id, params) {
        const text = await aliasmode(params as AliasModeArgs);
        return { content: [{ type: "text", text }], details: {} };
      },
    });

    pi.on("tool_call", async (event, ctx) => {
      const input = event.input as Record<string, any>;
      if (FILE_TOOLS.has(event.toolName)) {
        const verdict = fence.check(input.path, event.toolName === "read");
        if (!verdict.ok) return { block: true, reason: verdict.reason };
        input.path = verdict.path; // Pi opens exactly the path the fence checked
        return undefined;
      }
      if (event.toolName === "bash") {
        const verdict = fence.command(String(input.command ?? ""));
        if (verdict.run) return undefined;
        if (!verdict.ask) return { block: true, reason: verdict.reason };
        const yes = ctx.hasUI && (await ctx.ui.confirm(verdict.reason, `Run it?\n\n${input.command}`));
        return yes ? undefined : { block: true, reason: "The user said no to this command. Don't run it again." };
      }
      return undefined;
    });
  };
}
