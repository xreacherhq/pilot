// Shared by terminal.mjs and demo.mjs: a fake Pilot cloud that replays turns.mjs, a
// tmux runner, and tmux captures (capture-pane -e) drawn as a terminal window in Chrome.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

import { TURNS } from "./turns.mjs";

export const need = createRequire(join(resolve(process.env.SHOTS_DEPS || "."), "x.js"));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The fake cloud (docs/protocol.md): one replayed turn per request. stepMs: how long each step shows. */
export async function fakeCloud({ stepMs = 200 } = {}) {
  let n = 0;
  const server = createServer(async (req, res) => {
    for await (const _ of req);
    if (req.url !== "/api/pilot/cli/turn") return res.writeHead(200).end("{}");
    const t = TURNS[n++];
    res.writeHead(200, { "Content-Type": "application/x-ndjson" });
    const send = (e) => res.write(`${JSON.stringify(e)}\n`);
    for (const s of t.steps) {
      send({ type: "tool", id: s.id, title: s.title, status: "running" });
      await sleep(stepMs);
      send({ type: "tool", id: s.id, title: s.title, status: "success", result: s.result });
    }
    for (const w of t.text.match(/[\s\S]{1,24}/g)) send({ type: "text", delta: w }), await sleep(10);
    // As the cloud sends them (the app's bridgeTools.ts).
    const { ask, confirm } = t;
    if (ask) send({ type: "ask", id: ask.id, question: ask.question, options: ask.options.map(({ label, value }) => ({ label, value })), allowCustom: ask.allowCustom });
    if (confirm) send({ type: "confirm", approvalId: confirm.id, title: confirm.title, body: confirm.body, confirmLabel: confirm.confirmLabel });
    send({ type: "done", conversationId: "t1" });
    res.end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { host: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

/** A tmux server of its own: tmux("new-session", ...), tmux.capture(), tmux.keys(...). */
export function tmuxOn(socket) {
  const tmux = (...a) => execFileSync("tmux", ["-L", socket, ...a], { encoding: "utf8" });
  tmux.capture = () => tmux("capture-pane", "-e", "-p", "-t", "s");
  tmux.keys = (...k) => tmux("send-keys", "-t", "s", ...k);
  tmux.start = (cols, rows, cmd) => tmux("new-session", "-d", "-s", "s", "-x", String(cols), "-y", String(rows), cmd);
  tmux.kill = () => {
    try {
      tmux("kill-server");
    } catch {}
  };
  return tmux;
}

// ANSI -> HTML. Block elements (█ ▀ ▄ ▌) fill the whole cell like a real terminal, so the wordmark has no stripes.
const P = ["#1b1f27", "#ff7b72", "#7ee787", "#e3b341", "#79c0ff", "#d2a8ff", "#56d4dd", "#c9d1d9",
  "#6e7681", "#ffa198", "#a5f0b5", "#f2cc60", "#a5d6ff", "#e2c5ff", "#b3f0ff", "#ffffff"];
const FG = "#c9d1d9";
const c256 = (i) => {
  if (i < 16) return P[i];
  if (i >= 232) return `rgb(${Array(3).fill(8 + (i - 232) * 10)})`;
  const s = [0, 95, 135, 175, 215, 255];
  i -= 16;
  return `rgb(${s[Math.floor(i / 36)]},${s[Math.floor(i / 6) % 6]},${s[i % 6]})`;
};
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
const BLOCK = { "█": "kf", "▀": "kt", "▄": "kb", "▌": "kl" };
// Glyphs outside the web font fall back to another font: keep them one cell wide.
const cells = (s, fg) =>
  [...s].map((c) => (BLOCK[c] ? `<i class="${BLOCK[c]}" style="--c:${fg || FG}"></i>` : c.charCodeAt(0) > 0x7f ? `<i>${esc(c)}</i>` : esc(c))).join("");
function html(src) {
  let st = {};
  let o = "";
  for (const p of src.split(/(\x1b\[[0-9;:]*m)/)) {
    const m = p.match(/^\x1b\[([0-9;:]*)m$/);
    if (!m) {
      const fg = st.inv ? st.bg || "#11151c" : st.fg;
      const bg = st.inv ? st.fg || FG : st.bg;
      const css = [fg && `color:${fg}`, bg && `background:${bg}`, st.b && "font-weight:700", st.d && "opacity:.55", st.i && "font-style:italic"].filter(Boolean).join(";");
      if (p) o += css ? `<span style="${css}">${cells(p, fg)}</span>` : cells(p, fg);
      continue;
    }
    const a = (m[1] || "0").split(/[;:]/).map(Number);
    for (let i = 0; i < a.length; i++) {
      const v = a[i];
      if (v === 0) st = {};
      else if (v === 1) st.b = 1;
      else if (v === 2) st.d = 1;
      else if (v === 3) st.i = 1;
      else if (v === 7) st.inv = 1;
      else if (v === 22) st.b = st.d = 0;
      else if (v === 23) st.i = 0;
      else if (v === 27) st.inv = 0;
      else if (v >= 30 && v <= 37) st.fg = P[v - 30];
      else if (v >= 90 && v <= 97) st.fg = P[v - 82];
      else if (v >= 40 && v <= 47) st.bg = P[v - 40];
      else if (v === 39) st.fg = 0;
      else if (v === 49) st.bg = 0;
      else if (v === 38 || v === 48) {
        const k = v === 38 ? "fg" : "bg";
        if (a[i + 1] === 5) (st[k] = c256(a[i + 2])), (i += 2);
        else if (a[i + 1] === 2) (st[k] = `rgb(${a[i + 2]},${a[i + 3]},${a[i + 4]})`), (i += 4);
      }
    }
  }
  return o || " ";
}

const font = (w) => readFileSync(need.resolve(`@fontsource/jetbrains-mono/files/jetbrains-mono-latin-${w}-normal.woff2`)).toString("base64");
let css;
const style = () =>
  (css ??= `
@font-face{font-family:JBM;src:url(data:font/woff2;base64,${font(400)});font-weight:400}
@font-face{font-family:JBM;src:url(data:font/woff2;base64,${font(700)});font-weight:700}
body{margin:0;background:#0b0e14;padding:36px;display:inline-block}
.win{background:#11151c;border-radius:12px;border:1px solid #2a303b;box-shadow:0 20px 60px rgba(0,0,0,.55);overflow:hidden}
.bar{height:38px;display:flex;align-items:center;padding:0 16px;background:#161b22;border-bottom:1px solid #232934;position:relative}
.dot{width:12px;height:12px;border-radius:50%;margin-right:8px}
.t{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font:500 13px system-ui,sans-serif;color:#8b949e}
pre{margin:0;padding:16px 20px 18px;font:14px/19px JBM,'DejaVu Sans Mono',monospace;color:${FG}}
i{font-style:normal;display:inline-block;width:8.4px;height:19px;vertical-align:top;text-align:center;font-family:'DejaVu Sans Mono',monospace;overflow:visible}
i.kf{background:var(--c)} i.kt{background:linear-gradient(var(--c) 50%,transparent 50%)}
i.kb{background:linear-gradient(transparent 50%,var(--c) 50%)} i.kl{background:linear-gradient(90deg,var(--c) 50%,transparent 50%)}
`);

/** A capture as a terminal window page. size: { cols, rows } for a fixed window (video frames). */
export function windowPage(capture, title, size) {
  let lines = capture.replace(/\n$/, "").split("\n");
  if (size) lines = [...lines, ...Array(Math.max(0, size.rows - lines.length)).fill("")].slice(0, size.rows);
  const dots = ["#ff5f57", "#febc2e", "#28c840"].map((c) => `<span class="dot" style="background:${c}"></span>`).join("");
  const pre = size ? ` style="width:${(size.cols * 8.4).toFixed(1)}px;height:${size.rows * 19}px;overflow:hidden"` : "";
  return `<!doctype html><style>${style()}</style><div class="win"><div class="bar">${dots}<div class="t">${esc(title)}</div></div><pre${pre}>${lines.map(html).join("\n")}</pre></div>`;
}

/** Chrome draws each page to a PNG buffer: shoot([html...], scale) -> [Buffer...]. */
export async function shoot(pages, scale = 2) {
  const puppeteer = need("puppeteer-core");
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
  const tab = await browser.newPage();
  await tab.setViewport({ width: 2000, height: 900, deviceScaleFactor: scale });
  const out = [];
  for (const page of pages) {
    await tab.setContent(page, { waitUntil: "load" });
    await tab.evaluate(() => document.fonts.ready);
    out.push(await (await tab.$("body")).screenshot());
  }
  await browser.close();
  return out;
}
