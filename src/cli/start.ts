import { main } from "@earendil-works/pi-coding-agent";

import { Fence } from "../bridge/fence.js";
import { bridgeExtension } from "../bridge/tools.js";
import type { Auth } from "./auth.js";
import { cloudExtension } from "./cloud.js";
import { localExtension } from "./local.js";

/** The tools Pi runs logged in: what the cloud may ask for, plus Pilot's dialogs. */
const CLOUD_TOOLS = "ls,read,write,edit,bash,aliasmode,xreacher_ask,xreacher_confirm";

/** Pi's TUI, logged in (the cloud is the model) or out (the user's own key). */
export async function start(args: string[], auth: Auth | null): Promise<void> {
  const cwd = process.cwd();
  const bridge = bridgeExtension(new Fence(cwd));
  if (auth) {
    await main(["--provider", "xreacher", "--model", "pilot", "--no-session", "--tools", CLOUD_TOOLS, ...args], {
      extensionFactories: [
        { name: "xreacher-bridge", factory: bridge },
        { name: "xreacher-cloud", factory: cloudExtension(auth, cwd) },
      ],
    });
  } else {
    await main(args, {
      extensionFactories: [
        { name: "xreacher-bridge", factory: bridge },
        { name: "xreacher-local", factory: localExtension() },
      ],
    });
  }
}
