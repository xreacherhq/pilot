# README screenshots

Both replay the same two real Pilot turns (`screenshots/turns.mjs`: dev server, 2026-11-30, made-up handles, no lead data). Needs tmux and Chrome (`CHROME=/path/to/chrome` if it is not `/usr/bin/google-chrome`). Run from the repo root:

```sh
npm run build
npm i --prefix /tmp/shots-deps puppeteer-core sharp @fontsource/jetbrains-mono
SHOTS_DEPS=/tmp/shots-deps node scripts/screenshots/terminal.mjs   # assets/screenshot-terminal.png
SHOTS_DEPS=/tmp/shots-deps node scripts/screenshots/web.mjs http://127.0.0.1:3001/preview/pilot   # assets/screenshot-web.png
```

`terminal.mjs` runs the real `xr` (logged in to a fake cloud on localhost) in tmux and draws the capture as a window. `web.mjs` needs the Xreacher app (closed source) running locally in dev mode: its `/preview/pilot` page is the real Pilot view without a login; the chat list on the left came from sample titles passed to that page.
