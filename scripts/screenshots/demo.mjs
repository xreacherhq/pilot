// assets/demo.gif: the installer (piped from a stand-in curl, a stand-in npm that takes 3 s),
// then `xr` (signed in to the fake cloud) and one replayed Pilot turn, filmed in tmux.
// Needs ffmpeg as well. Usage (see ../screenshots.md): node scripts/screenshots/demo.mjs [out.gif]
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { fakeCloud, shoot, sleep, tmuxOn, windowPage } from "./term.mjs";
import { PROMPT } from "./turns.mjs";

const out = resolve(process.argv[2] || "assets/demo.gif");
const size = { cols: 100, rows: 34 };
const cloud = await fakeCloud({ stepMs: 650 });

// A clean home, logged in to the fake cloud. Stand-ins: curl serves this repo's install.sh,
// npm "installs" xr (this repo's dist/) in 3 s, fd and ripgrep keep Pi quiet offline.
const home = mkdtempSync(join(tmpdir(), "xr-demo-"));
const cwd = join(home, "outbound");
const bin = join(home, "bin");
for (const dir of [join(home, ".xreacher"), cwd, bin]) mkdirSync(dir, { recursive: true });
writeFileSync(join(home, ".xreacher", "auth.json"), JSON.stringify({ host: cloud.host, token: "xrk_demo", email: "you@example.com" }), { mode: 0o600 });
const tool = (name, body) => (writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`), chmodSync(join(bin, name), 0o755));
tool("curl", `cat ${resolve("install.sh")}`);
tool("npm", `case $1 in -v) echo 11.6.2 ;; view) echo 0.1.0 ;; install) sleep 3; for c in xr xreacher; do printf '#!/bin/sh\\nexec ${process.execPath} ${resolve("dist/cli/main.js")} "$@"\\n' > ${bin}/$c; chmod +x ${bin}/$c; done ;; esac`);
for (const t of ["fd", "rg"]) tool(t, "exit 0");

const tmux = tmuxOn("xr-demo");
const env = `env -i PATH=${bin}:${process.env.PATH} HOME=${home} TERM=xterm-256color COLORTERM=truecolor LANG=C.UTF-8 PI_OFFLINE=1 PS1='$ '`;
tmux.start(size.cols, size.rows, `cd ${cwd} && ${env} sh`);

// Film: a capture every ~66 ms while the script below types; same frames merge into one longer frame.
const frames = [];
let title = "~/outbound";
let filming = true;
const film = (async () => {
  let last = 0;
  while (filming) {
    const now = Date.now();
    const cap = tmux.capture().split(home).join("~");
    if (frames.length && frames.at(-1).cap === cap && frames.at(-1).title === title) frames.at(-1).ms += now - last;
    else {
      if (frames.length) frames.at(-1).ms += now - last;
      frames.push({ cap, title, ms: 0 });
    }
    last = now;
    await sleep(Math.max(5, 66 - (Date.now() - now)));
  }
  frames.at(-1).ms += Date.now() - last;
})();
const type = async (text, ms = 28) => {
  for (const ch of text) tmux.keys("-l", ch === ";" ? "\\;" : ch), await sleep(ms); // a bare ; ends a tmux command
};

await sleep(700);
await type("curl -fsSL https://raw.githubusercontent.com/xreacherhq/pilot/main/install.sh | sh");
await sleep(400);
tmux.keys("Enter");
await sleep(7500); // sky, install, finish: the installer starts xr itself
title = "xr — ~/outbound";
await sleep(4200); // the splash
await type(PROMPT, 12);
await sleep(500);
tmux.keys("Enter");
await sleep(8000); // steps, then the answer and Pilot's question
tmux.keys("Enter"); // "Yes, go"
await sleep(6500);
filming = false;
await film;
tmux.kill();
cloud.close();

// Frames -> PNGs -> one GIF (one palette for all, only changed rectangles).
const dir = mkdtempSync(join(tmpdir(), "xr-demo-frames-"));
const pngs = await shoot(frames.map((f) => windowPage(f.cap, f.title, size)), Number(process.env.SCALE || 2));
let list = "";
pngs.forEach((png, i) => {
  writeFileSync(join(dir, `f${i}.png`), png);
  list += `file 'f${i}.png'\nduration ${(Math.max(frames[i].ms, 20) / 1000).toFixed(3)}\n`;
});
list += `file 'f${pngs.length - 1}.png'\n`; // ffmpeg's concat needs the last file twice for its duration
writeFileSync(join(dir, "list.txt"), list);
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", join(dir, "list.txt"),
  "-vf", "fps=15,split[a][b];[a]palettegen=max_colors=96:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle",
  "-loop", "0", out]);
rmSync(dir, { recursive: true, force: true });
rmSync(home, { recursive: true, force: true });
console.log(`${out}: ${frames.length} frames, ${(statSync(out).size / 1e6).toFixed(1)} MB`);
