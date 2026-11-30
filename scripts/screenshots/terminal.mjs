// assets/screenshot-terminal.png: the real `xr` TUI (dist/, logged in) against a fake
// cloud that replays turns.mjs, run in tmux, captured with colours, drawn as a window.
// Usage (see ../screenshots.md): node scripts/screenshots/terminal.mjs [out.png]
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { fakeCloud, need, shoot, sleep, tmuxOn, windowPage } from "./term.mjs";
import { PROMPT } from "./turns.mjs";

const out = resolve(process.argv[2] || "assets/screenshot-terminal.png");
const xr = resolve("dist/cli/main.js");
const cloud = await fakeCloud();

// A clean home: logged in to the fake cloud, started in ~/outbound.
const home = mkdtempSync(join(tmpdir(), "xr-shot-"));
const cwd = join(home, "outbound");
const bin = join(home, "bin");
for (const dir of [join(home, ".xreacher"), cwd, bin]) mkdirSync(dir, { recursive: true });
writeFileSync(join(home, ".xreacher", "auth.json"), JSON.stringify({ host: cloud.host, token: "xrk_demo", email: "you@example.com" }), { mode: 0o600 });
// fd and ripgrep stand-ins: offline, Pi would warn that it can't download them.
for (const tool of ["fd", "rg"]) writeFileSync(join(bin, tool), "#!/bin/sh\nexit 0\n"), chmodSync(join(bin, tool), 0o755);

const tmux = tmuxOn("xr-shot");
const env = `env -i PATH=${bin}:${process.env.PATH} HOME=${home} TERM=xterm-256color COLORTERM=truecolor LANG=C.UTF-8 PI_OFFLINE=1 XREACHER_NO_ANIM=1`;
tmux.start(104, 78, `cd ${cwd} && ${env} ${process.execPath} ${xr}; sleep 60`);
await sleep(4000);
tmux.keys("-l", PROMPT);
await sleep(500);
tmux.keys("Enter"); // the prompt
await sleep(6000);
tmux.keys("Enter"); // "Yes, go"
await sleep(7000);
const lines = tmux.capture().split(home).join("~").split("\n");
tmux.kill();
cloud.close();
while (lines.length && !lines.at(-1).trim()) lines.pop();

const sharp = need("sharp");
const [png] = await shoot([windowPage(lines.join("\n"), "xr — ~/outbound")]);
await sharp(png).png({ palette: true, quality: 90, effort: 10 }).toFile(out);
console.log(out);
