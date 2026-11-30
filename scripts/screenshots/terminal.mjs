// assets/screenshot-terminal.png: the real `xr` TUI (dist/, logged in) against a fake
// cloud that replays turns.mjs, run in tmux, captured with colours, drawn as a window.
// Usage (see ../screenshots.md): node scripts/screenshots/terminal.mjs [out.png]
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { PROMPT, TURNS } from "./turns.mjs";

const need = createRequire(join(resolve(process.env.SHOTS_DEPS || "."), "x.js"));
const puppeteer = need("puppeteer-core");
const sharp = need("sharp");
const out = resolve(process.argv[2] || "assets/screenshot-terminal.png");
const xr = resolve("dist/cli/main.js");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The fake cloud: docs/protocol.md, one replayed turn per request.
let n = 0;
const server = createServer(async (req, res) => {
  for await (const _ of req);
  if (req.url !== "/api/pilot/cli/turn") return res.writeHead(200).end("{}");
  const t = TURNS[n++];
  res.writeHead(200, { "Content-Type": "application/x-ndjson" });
  const send = (e) => res.write(`${JSON.stringify(e)}\n`);
  for (const s of t.steps) {
    send({ type: "tool", id: s.id, title: s.title, status: "running" });
    await sleep(200);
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

// A clean home: logged in to the fake cloud, started in ~/outbound.
const home = mkdtempSync(join(tmpdir(), "xr-shot-"));
const cwd = join(home, "outbound");
mkdirSync(join(home, ".xreacher"), { recursive: true });
mkdirSync(cwd);
const host = `http://127.0.0.1:${server.address().port}`;
writeFileSync(join(home, ".xreacher", "auth.json"), JSON.stringify({ host, token: "xrk_demo", email: "" }), { mode: 0o600 });

const tmux = (...a) => execFileSync("tmux", ["-L", "xr-shot", ...a], { encoding: "utf8" });
const env = `env -i PATH=${process.env.PATH} HOME=${home} TERM=xterm-256color COLORTERM=truecolor LANG=C.UTF-8 PI_OFFLINE=1`;
tmux("new-session", "-d", "-s", "xr", "-x", "104", "-y", "80", `cd ${cwd} && ${env} ${process.execPath} ${xr}; sleep 60`);
await sleep(4000);
tmux("send-keys", "-t", "xr", "-l", PROMPT);
await sleep(500);
tmux("send-keys", "-t", "xr", "Enter"); // the prompt
await sleep(6000);
tmux("send-keys", "-t", "xr", "Enter"); // "Yes, go"
await sleep(7000);
let lines = tmux("capture-pane", "-e", "-p", "-t", "xr").split(home).join("~").split("\n");
tmux("kill-server");
server.close();
// From Pilot's welcome line down (Pi's own banner and offline warnings above it are left out).
lines = lines.slice(lines.findIndex((l) => l.includes("Xreacher Pilot, signed in")));
while (lines.length && !lines.at(-1).trim()) lines.pop();

// ANSI -> HTML.
const P = ["#1b1f27", "#ff7b72", "#7ee787", "#e3b341", "#79c0ff", "#d2a8ff", "#56d4dd", "#c9d1d9",
  "#6e7681", "#ffa198", "#a5f0b5", "#f2cc60", "#a5d6ff", "#e2c5ff", "#b3f0ff", "#ffffff"];
const c256 = (i) => {
  if (i < 16) return P[i];
  if (i >= 232) return `rgb(${Array(3).fill(8 + (i - 232) * 10)})`;
  const s = [0, 95, 135, 175, 215, 255];
  i -= 16;
  return `rgb(${s[Math.floor(i / 36)]},${s[Math.floor(i / 6) % 6]},${s[i % 6]})`;
};
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
// Glyphs outside the web font fall back to another font: keep them one cell wide.
const cells = (s) => esc(s).replace(/[^\x00-\x7f]/gu, (c) => `<i>${c}</i>`);
function html(src) {
  let st = {};
  let o = "";
  for (const p of src.split(/(\x1b\[[0-9;:]*m)/)) {
    const m = p.match(/^\x1b\[([0-9;:]*)m$/);
    if (!m) {
      const css = [st.fg && `color:${st.fg}`, st.bg && `background:${st.bg}`, st.b && "font-weight:700", st.d && "opacity:.55", st.i && "font-style:italic"].filter(Boolean).join(";");
      if (p) o += css ? `<span style="${css}">${cells(p)}</span>` : cells(p);
      continue;
    }
    const a = (m[1] || "0").split(/[;:]/).map(Number);
    for (let i = 0; i < a.length; i++) {
      const v = a[i];
      if (v === 0) st = {};
      else if (v === 1) st.b = 1;
      else if (v === 2) st.d = 1;
      else if (v === 3) st.i = 1;
      else if (v === 22) st.b = st.d = 0;
      else if (v === 23) st.i = 0;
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
const page = `<!doctype html><style>
@font-face{font-family:JBM;src:url(data:font/woff2;base64,${font(400)});font-weight:400}
@font-face{font-family:JBM;src:url(data:font/woff2;base64,${font(700)});font-weight:700}
body{margin:0;background:#0b0e14;padding:36px;display:inline-block}
.win{background:#11151c;border-radius:12px;border:1px solid #2a303b;box-shadow:0 20px 60px rgba(0,0,0,.55);overflow:hidden}
.bar{height:38px;display:flex;align-items:center;padding:0 16px;background:#161b22;border-bottom:1px solid #232934;position:relative}
.dot{width:12px;height:12px;border-radius:50%;margin-right:8px}
.t{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font:500 13px system-ui,sans-serif;color:#8b949e}
pre{margin:0;padding:18px 22px 20px;font:13.5px/1.45 JBM,'DejaVu Sans Mono',monospace;color:#c9d1d9}
i{font-style:normal;display:inline-block;width:1ch;text-align:center;font-family:'DejaVu Sans Mono',monospace}
</style><div class="win"><div class="bar"><span class="dot" style="background:#ff5f57"></span><span class="dot" style="background:#febc2e"></span><span class="dot" style="background:#28c840"></span><div class="t">xr — ~/outbound</div></div><pre>${lines.map(html).join("\n")}</pre></div>`;

const browser = await puppeteer.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const tab = await browser.newPage();
await tab.setViewport({ width: 1400, height: 800, deviceScaleFactor: 2 });
await tab.setContent(page, { waitUntil: "load" });
await tab.evaluate(() => document.fonts.ready);
const png = await (await tab.$("body")).screenshot();
await browser.close();
await sharp(png).png({ palette: true, quality: 90, effort: 10 }).toFile(out);
console.log(out);
