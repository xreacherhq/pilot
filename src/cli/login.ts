import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

import { saveAuth, type Auth } from "./auth.js";

/**
 * `xr login`: the browser shows a one-time code on <host>/pilot/device (signed
 * in, or after signing up free); the user pastes it here and the CLI trades it
 * for a token. The code only ever shows to its own account.
 */

type Opts = {
  fetchImpl?: typeof fetch;
  log?: (line: string) => void;
  /** Says where to get the code (the link is opened too). */
  show?: (url: string) => void;
  open?: (url: string) => void;
  /** The pasted code, or null when the user gives up (empty line, Ctrl-C, end of input). */
  ask?: (again: boolean) => Promise<string | null>;
  /** A pasted code that didn't work. */
  wrong?: (why: string) => void;
};

export async function login(host: string, opts: Opts = {}): Promise<Auth> {
  const f = opts.fetchImpl ?? fetch;
  const log = opts.log ?? ((line: string) => console.log(line));
  const url = `${host}/pilot/device`;
  const tokenUrl = `${host}/api/pilot/device/token`;
  // The server has the sign-in (GET on the token endpoint is 405), before sending anyone to a page that isn't there.
  const probe = await f(tokenUrl, { method: "GET" }).catch((error) => {
    const why = error?.cause?.code || error?.cause?.message || error?.message || String(error);
    throw new Error(`Couldn't reach ${host} (${why}). Check your connection, or set the server: xr config host <url>`);
  });
  if (probe.status === 404) throw new Error(`${host} has no Pilot sign-in yet. Use your own model key for now (run xr), or set another server: xr config host <url>`);
  (opts.show ?? ((u: string) => log(`\nOpen ${u} (sign up free if you have no account), copy the code there and paste it here.\n`)))(url);
  (opts.open ?? openBrowser)(url);
  const ask = opts.ask ?? ((again: boolean) => askLine(again ? "Code: " : "Paste the code: "));
  const wrong = opts.wrong ?? ((why: string) => log(why));

  for (let again = false; ; again = true) {
    const pasted = (await ask(again))?.trim();
    if (!pasted) throw new Error("No code pasted. Run xr login when you have it.");
    const res = await f(tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: pasted }),
    }).catch(() => null);
    if (!res) {
      wrong(`Couldn't reach ${host}. Paste the code again to retry.`);
      continue;
    }
    const body: any = await res.json().catch(() => ({}));
    if (body.token) {
      const auth = { host, token: String(body.token), email: String(body.email || "") };
      saveAuth(auth);
      return auth;
    }
    if (res.status === 429) wrong("Too many tries. Wait a minute, refresh the page and paste the new code.");
    else if (body.error === "invalid_code") wrong("That code didn't work: each one works once, for 10 minutes. Refresh the page and paste the new code.");
    else throw new Error(`Xreacher answered ${res.status}.`);
  }
}

/** One line from the terminal (or from a pipe: `echo CODE | xr login`); null on Ctrl-C or end of input. */
export function askLine(prompt: string): Promise<string | null> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
    let answered = false;
    const done = (value: string | null) => {
      if (answered) return;
      answered = true;
      rl.close();
      resolve(value);
    };
    rl.on("SIGINT", () => done(null));
    rl.on("close", () => done(null));
    rl.question(prompt, (line) => done(line));
  });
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
