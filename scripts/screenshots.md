# README screenshots and demo

All three replay the same two real Pilot turns (`screenshots/turns.mjs`: dev server, 2026-11-30, made-up handles, no lead data). Needs tmux and Chrome (`CHROME=/path/to/chrome` if it is not `/usr/bin/google-chrome`), and ffmpeg for the GIF. Run from the repo root:

```sh
npm run build
npm i --prefix /tmp/shots-deps puppeteer-core sharp @fontsource/jetbrains-mono
SHOTS_DEPS=/tmp/shots-deps node scripts/screenshots/terminal.mjs   # assets/screenshot-terminal.png
SHOTS_DEPS=/tmp/shots-deps node scripts/screenshots/demo.mjs       # assets/demo.gif (about a minute)
SHOTS_DEPS=/tmp/shots-deps node scripts/screenshots/web.mjs http://127.0.0.1:3001/preview/pilot   # assets/screenshot-web.png
```

`demo.mjs` films a shell in tmux: this repo's `install.sh` piped from a stand-in `curl` (a stand-in `npm` "installs" `dist/` in 3 s), which starts `xr` at its end, and one turn, about 15 frames a second, drawn in Chrome and joined by ffmpeg. `terminal.mjs` runs the real `xr` (logged in to a fake cloud on localhost) in tmux and draws the capture as a window. `web.mjs` needs the Xreacher app (closed source) running locally in dev mode: its `/preview/pilot` page is the real Pilot view without a login; the chat list on the left came from sample titles passed to that page.
