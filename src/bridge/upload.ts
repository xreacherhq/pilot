import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, relative, resolve } from "node:path";

import { isSecret } from "./fence.js";

/**
 * Files for the cloud: a file from the user's computer goes to their Xreacher
 * workspace whole (Pilot gets its id, not its rows), and the terminal's file
 * picker, which is what Pilot's "choose a file" card is here.
 */

const MAX_BYTES = 25 * 1024 * 1024;
/** What a list of leads comes as. */
const LISTS = /\.(csv|tsv|xlsx|xlsm|xls|ods|txt)$/i;

type Ui = { select(title: string, options: string[]): Promise<string | undefined>; input(title: string): Promise<string | undefined> };

/** The folder's lead files (its own and one folder down), newest first, as paths from the folder. */
export function leadFiles(root: string, max = 15): string[] {
  const found: { path: string; at: number }[] = [];
  const look = (dir: string, deeper: boolean) => {
    let names: { name: string; isDirectory(): boolean; isFile(): boolean }[];
    try {
      names = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const d of names) {
      if (d.name.startsWith(".") || d.name === "node_modules" || isSecret(d.name)) continue;
      const path = join(dir, d.name);
      if (d.isDirectory() && deeper) look(path, false);
      else if (d.isFile() && LISTS.test(d.name)) found.push({ path: relative(root, path), at: statSync(path).mtimeMs });
    }
  };
  look(root, true);
  return found.sort((a, b) => b.at - a.at).slice(0, max).map((f) => f.path);
}

const TYPE = "Type a path";
const NONE = "No file";

/**
 * The file picker in a terminal: the folder's lead files to choose from, or a
 * path to type (theirs to give, so it may lie outside the folder). Undefined
 * when they choose none.
 */
export async function pickFile(root: string, ui: Ui | undefined, reason = ""): Promise<string | undefined> {
  if (!ui) throw new Error("There is no terminal to choose a file in: pass a path.");
  const title = `Choose a file${reason ? `: ${reason}` : ""}`;
  const files = leadFiles(root);
  const pick = files.length ? await ui.select(title, [...files, TYPE, NONE]) : TYPE;
  if (!pick || pick === NONE) return undefined;
  if (pick !== TYPE) return join(root, pick);
  const typed = (await ui.input(files.length ? "Path to the file" : `${title}. No CSV or spreadsheet in this folder: path to the file`))
    ?.trim()
    .replace(/^(['"])(.*)\1$/, "$2"); // a dragged-in path comes quoted
  if (!typed) return undefined;
  const path = resolve(root, typed === "~" || typed.startsWith("~/") ? join(homedir(), typed.slice(1)) : typed);
  if (isSecret(path)) throw new Error(`${typed} may hold secrets, so it is not sent.`);
  if (!existsSync(path) || !statSync(path).isFile()) throw new Error(`There is no file at ${typed}.`);
  return path;
}

/** Sends one file to the workspace's files. Answers with the line Pilot reads: [file <name> · id <id> · <size>]. */
export async function uploadFile(auth: { host: string; token: string }, path: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  const name = basename(path);
  if (statSync(path).size > MAX_BYTES) throw new Error(`${name} is over 25 MB, too big to send.`);
  const form = new FormData();
  form.append("file", new Blob([readFileSync(path)], { type: /\.csv$/i.test(name) ? "text/csv" : "" }), name);
  const res = await fetchImpl(`${auth.host}/api/agent/files`, {
    method: "POST",
    headers: { Authorization: `Bearer ${auth.token}` },
    body: form,
    signal: AbortSignal.timeout(120_000),
  });
  const body: any = await res.json().catch(() => null);
  if (!res.ok || !body?.id)
    throw new Error(body?.error || (res.status === 413 ? `${name} is too big for the server to take.` : `Sending ${name} failed (HTTP ${res.status}).`));
  return body.note || `[file ${body.name ?? name} · id ${body.id}]`;
}
