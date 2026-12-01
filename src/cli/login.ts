import { spawn, spawnSync } from "node:child_process";

import { saveAuth, type Auth } from "./auth.js";

/**
 * `xr login`: the device-code flow. The CLI asks for a code, the user approves
 * it on <host>/pilot/device while signed in, and the CLI's poll gets a token.
 */

type Start = { deviceCode: string; userCode: string; verificationPath: string; interval: number; expiresIn: number };

export async function login(
  host: string,
  opts: {
    fetchImpl?: typeof fetch;
    log?: (line: string) => void;
    show?: (code: string, url: string, copied: boolean) => void;
    open?: (url: string) => void;
    copy?: (text: string) => boolean;
    sleep?: (ms: number) => Promise<void>;
  } = {},
): Promise<Auth> {
  const f = opts.fetchImpl ?? fetch;
  const log = opts.log ?? ((line: string) => console.log(line));
  const show =
    opts.show ??
    ((code: string, url: string, copied: boolean) =>
      log(`\nYour code: ${code}${copied ? " (copied)" : ""}\nOpen ${url}\n${copied ? "paste" : "type"} the code there and approve it (sign up free if you have no account).\n`));
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  const started = await f(`${host}/api/pilot/device`, { method: "POST" }).catch((error) => {
    const why = error?.cause?.code || error?.cause?.message || error?.message || String(error);
    throw new Error(`Couldn't reach ${host} (${why}). Check your connection, or set the server: xr config host <url>`);
  });
  if (started.status === 404) throw new Error(`${host} has no Pilot sign-in yet. Use your own model key for now (run xr), or set another server: xr config host <url>`);
  if (!started.ok) throw new Error(`Xreacher answered ${started.status}. Try again in a minute.`);
  const start = (await started.json()) as Start;
  const url = `${host}${start.verificationPath}`;
  show(start.userCode, url, (opts.copy ?? copyText)(start.userCode));
  (opts.open ?? openBrowser)(url);

  const until = Date.now() + start.expiresIn * 1000;
  while (Date.now() < until) {
    await sleep(start.interval * 1000);
    const res = await f(`${host}/api/pilot/device/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceCode: start.deviceCode }),
    }).catch(() => null);
    if (!res) continue; // a network blip: ask again next time
    const body: any = await res.json().catch(() => ({}));
    if (body.token) {
      const auth = { host, token: String(body.token), email: String(body.email || "") };
      saveAuth(auth);
      return auth;
    }
    if (body.error === "access_denied") throw new Error("The login was refused in the browser.");
    if (body.error === "expired_token") break;
    if (!res.ok && res.status !== 429) throw new Error(`Xreacher answered ${res.status}.`);
  }
  throw new Error("The code expired. Run xr login again.");
}

/** Best effort, so the browser only needs a paste: false when no clipboard tool answered. */
function copyText(text: string): boolean {
  const tools: [string, string[]][] =
    process.platform === "darwin"
      ? [["pbcopy", []]]
      : process.platform === "win32"
        ? [["clip", []]]
        : [
            ...(process.env.WAYLAND_DISPLAY ? [["wl-copy", []] as [string, string[]]] : []),
            ["xclip", ["-selection", "clipboard"]],
            ["xsel", ["--clipboard", "--input"]],
            ["clip.exe", []], // WSL
          ];
  for (const [cmd, args] of tools) {
    try {
      if (spawnSync(cmd, args, { input: text, stdio: ["pipe", "ignore", "ignore"], timeout: 2000 }).status === 0) return true;
    } catch {
      // not installed: try the next one
    }
  }
  return false;
}

/** Best effort: the URL is printed anyway. */
function openBrowser(url: string): void {
  const [cmd, args] =
    process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
  try {
    spawn(cmd, args as string[], { stdio: "ignore", detached: true }).on("error", () => {}).unref();
  } catch {
    // no browser here: the printed link is enough
  }
}
