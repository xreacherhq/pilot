import { spawn } from "node:child_process";

import { saveAuth, type Auth } from "./auth.js";

/**
 * `xr login`: the device-code flow. The CLI asks for a code, the user approves
 * it on <host>/pilot/device while signed in, and the CLI's poll gets a token.
 */

type Start = { deviceCode: string; userCode: string; verificationPath: string; interval: number; expiresIn: number };

export async function login(
  host: string,
  opts: { fetchImpl?: typeof fetch; log?: (line: string) => void; open?: (url: string) => void; sleep?: (ms: number) => Promise<void> } = {},
): Promise<Auth> {
  const f = opts.fetchImpl ?? fetch;
  const log = opts.log ?? ((line: string) => console.log(line));
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  const started = await f(`${host}/api/pilot/device`, { method: "POST" });
  if (!started.ok) throw new Error(`Xreacher answered ${started.status}. Try again in a minute.`);
  const start = (await started.json()) as Start;
  const url = `${host}${start.verificationPath}?code=${encodeURIComponent(start.userCode)}`;
  log(`\nYour code: ${start.userCode}\nOpen ${url}\nand approve it there (sign up free if you have no account).\n`);
  (opts.open ?? openBrowser)(url);

  const until = Date.now() + start.expiresIn * 1000;
  while (Date.now() < until) {
    await sleep(start.interval * 1000);
    const res = await f(`${host}/api/pilot/device/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceCode: start.deviceCode }),
    });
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
