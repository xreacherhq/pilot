# Xreacher Pilot

[![GitHub stars](https://img.shields.io/github/stars/xreacherhq/pilot?style=flat&logo=github)](https://github.com/xreacherhq/pilot/stargazers)
[![npm](https://img.shields.io/npm/v/xreacher?logo=npm)](https://www.npmjs.com/package/xreacher)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A522.19-339933?logo=node.js)](https://nodejs.org)

**Open-source AI SDR agent: Claude Code for outbound and lead gen.** Describe who you sell to; Pilot finds the B2B leads, checks each one fits your ICP, writes the copy and runs cold outreach on X (Twitter), LinkedIn, email and Telegram. Open-source CLI, one-line install, free account or your own model key.

If Pilot saves you time, a ⭐ helps others find it.

You say what you want, in your terminal:

> find 500 SaaS founders who post about hiring and DM them on X

Pilot finds the leads, writes the copy, builds the campaign and runs it. The CLI is `xr` (or `xreacher`). It is built on [Pi](https://github.com/earendil-works/pi), the MIT agent toolkit, and uses Pi's terminal UI.

**Not affiliated with Anthropic.** "Claude Code" is only a comparison.

<!-- Demo: the installer, xr starting, one Pilot turn (scripts/screenshots/demo.mjs) -->
![Install, start xr, one Pilot turn](assets/demo.gif)

## 30-second start

```sh
curl -fsSL https://raw.githubusercontent.com/xreacherhq/pilot/main/install.sh | sh   # macOS, Linux
```

One line: it installs `xr` (`xreacher` is the same command) and starts Pilot right there, where you sign in free or use your own model key. Next time, run `xr` in the folder Pilot should work in. In a script or CI, or with `XR_NO_START=1`, it installs and stops.

The script installs the npm release (`xreacher`), and `xr` then keeps itself on the latest `main` (below). `curl -fsSL https://xreacher.com/install.sh | sh` is the same script.

Needs Node 22.19 or newer (the script checks and tells you how to get it; it never uses sudo). When npm's folder for commands is not on your PATH, the script links `xr` and `xreacher` into a folder that is (`~/.local/bin`, `~/bin`, `/usr/local/bin`), so they work in the terminal you already have open; if there is no such folder, it adds the PATH line to your shell's profile and shows the line to paste for this terminal. Or install it yourself, same package everywhere (on Windows, use npm in PowerShell):

```sh
npm install -g xreacher
pnpm add -g xreacher
bun add -g xreacher
npx xreacher                   # try it once, no install
```

<!-- Screenshot: xr building a campaign in the terminal -->
![xr in the terminal](assets/screenshot-terminal.png)

## How it works

1. **Tell it who you sell to.** One sentence, or point it at your website and it works out your ICP.
2. **It finds the people.** Lead search on X, LinkedIn and Telegram (1.9B+ leads), your own CSV, or the web.
3. **It checks each one fits**, and says why, before anything is sent.
4. **It writes the copy and builds the campaign:** DMs, connection requests, emails, follow-ups, with platform-safe limits.
5. **It runs it and checks back on its own:** replies, results, what to change.

Example turn (shortened):

```
> find 200 heads of growth at Series A SaaS in Europe and email them about our onboarding tool

Pilot: Found 214 people. 187 fit (B2B SaaS, Series A, growth or marketing lead);
       27 left out (agencies, no product). 161 have a checked email.
       Draft below, 3 short follow-ups. Send from you@yourco.com, 40/day? [yes/no]
```

## Local models and scripts

- **Ollama:** if Ollama runs on your computer, its models are in `/model` (provider `ollama`), nothing to set up. Another machine: `OLLAMA_HOST=10.0.0.5:11434 xr`.
- **Any OpenAI-compatible server** (LM Studio, vLLM, llama.cpp): add it to `~/.xreacher/agent/models.json` the way [Pi does](https://github.com/earendil-works/pi).
- **No terminal UI:** `xr -p "find 50 founders in Berlin"` prints the answer and exits; add `--mode json` for one JSON event per line, for scripts and CI.

## Commands

```
xr                     start Pilot in this folder
xr continue            back into your latest chat (also --continue, -c)
xr resume              pick an older chat (also --resume, -r)
xr connect             add Pilot's tools to Claude Code, Codex and Claude Desktop
xr mcp                 Pilot's tools as an MCP server (what xr connect adds)
xr login               sign in with your Xreacher account (free)
xr logout              forget the login on this computer
xr whoami              who is signed in, and which model answers
xr update              get the newest version now
xr config host [url]   the Xreacher server to sign in to
xr config ask on|off   ask before a risky shell command (off: commands just run)
xr config autoupdate on|off   keep xr up to date in the background (on)
xr version             this version and the build it is (--version, -v: the number only)
xr help                this list (also --help, -h)
```

`xr` keeps itself up to date. At a start, once a day at most and without holding anything up, it looks whether `main` has moved on; if so it builds the new version in the background, next to the installed one (`~/.xreacher/builds`), and runs it from the next start, saying "Updated to the latest Pilot." once. Nothing is replaced under a running session, and a failed look or build changes nothing. `xr config autoupdate off` stops it, `xr update` does it by hand, and `xr version` shows which build runs (and, when two installs are on your PATH, which file comes first).

`xreacher` takes the same commands. Anything else after `xr` goes to Pilot as your first message (`xr "find 50 founders in Berlin"`); a single word one typo away from a command (`xr logn`) gets the list instead.

If no model is set up yet, `xr` asks how you want to start: sign in with Xreacher (free) or use your own model key. `XREACHER_NO_ANIM=1` starts without the animation.

No account? Just run `xr`: it works locally with your own model (any key Pi supports, GPT included, or a Claude/ChatGPT plan through `xr connect`, below). Pick a model with `/model` and set the key the way Pi does (`ANTHROPIC_API_KEY` or `OPENROUTER_API_KEY` in the environment, or `/login` for a provider). Local mode has files and shell in the folder you start it in, and the free outbound toolkit below.

## On your Claude or ChatGPT plan

Already pay for Claude or ChatGPT? Run `xr connect` once. It adds Pilot's tools and skills to Claude Code, Codex and Claude Desktop (whichever you have), so Pilot works inside them on your plan, with no API key and no per-token bill. Then just ask, in any of them: "plan an outbound campaign for my product", "what are safe LinkedIn limits", "write a 3-step cold email sequence".

`xr mcp` is the server it adds, if you'd rather set it up by hand (`claude mcp add --scope user xreacher -- xr mcp`).

## The free outbound toolkit (no account)

Everything runs on your computer; your leads, mailboxes and keys stay in `~/.xreacher/pilot.db`.

- **Find companies**: web search, Y Combinator's directory, companies hiring a role right now (public Greenhouse, Lever and Ashby boards), local businesses from OpenStreetMap.
- **Research them**: their own site's team, about and contact pages, plus buying signals with no model calls: ads running (Meta pixel, Google Ads tag), no online booking, open roles, tech used, a contact form, a stale site.
- **Find who decides**: LinkedIn and X profiles by web search, likely work emails from the company's address pattern, checked before anything is sent (free account, or your Reoon/ZeroBounce key).
- **Send from your own mailbox**: Gmail / Google Workspace / most hosts (app password) or Microsoft 365 (your Azure app). A personal sequence per person, a pre-send check on every email (unfilled placeholders, "Hi name", too many links, spam phrases, unverified addresses), each mailbox's daily cap, the lead's working hours, follow-ups in the same thread, stopped by a reply, bounce or opt-out.
- **Replies and meetings**: replies read and answered in the chat; free times and booking on iClosed, Cal.com or Calendly, or from your calendar's ICS address.
- **More**: people talking about the problem on Hacker News, Reddit and the web; contact forms filled in your AliasMode browser; post drafts; CSV export.

Sending runs while `xr` (or Claude Code / Claude Desktop after `xr connect`) is open; `xr worker` keeps it going on its own.

A free Xreacher account (`xr login`, no card) adds 500 leads a month from Xreacher's databases (1.9B+ people on X, LinkedIn and Telegram), 500 email checks a month, and searches through Xreacher. DMs on X, LinkedIn and Telegram, managed accounts and proxies, and Pilot running 24/7 in the cloud are the paid plan.

## What is open, what is cloud

Open, in this repo (MIT):
- the CLI and its link to the cloud (`docs/protocol.md`)
- the agent core in `src/core/`, the code the Xreacher cloud imports from this package to run Pilot (`docs/core.md`; xreacher.com has run on this import since 2026-12-07): Pi set up for a server, the run of one turn (step cap, stop between steps, the next model when one fails, picking up after a restart), the ask-or-run gate, the repeat guard, and a user's own model reached only through a proxy. The engine underneath is [Pi](https://github.com/earendil-works/pi), also MIT.
- the local bridge and its fence
- the free outbound toolkit in `src/free/`: lead finding (web search, Y Combinator's directory, companies hiring a role, local businesses from OpenStreetMap), company research and buying signals, decision makers, email guessing and checking, sending sequences from your own mailboxes with a pre-send check, replies, booking, mentions, contact forms
- generic skills in `skills/` (21): platform limits, email sender rules and deliverability gates, cold-email law, warm-up, copywriting, follow-ups, lead sourcing, the free toolkit, reply handling, contact forms, social posts, campaign diagnosis, cold calling and Instagram DM facts, AliasMode basics and troubleshooting, benchmarks with sources
- `sandboxd/`: a code sandbox server you can host yourself (one gVisor container per workspace). The Xreacher cloud runs its sandboxes on hosted VMs today, not on this server.

Cloud (closed, in Xreacher):
- the lead data and data playbooks
- sending: accounts, proxies, the campaign engine
- what plugs into the core: Pilot's cloud tools and prompts, the rules for what needs your yes, where chats are stored, the allowance and billing, the stats

Logged in, the terminal is a window onto your Pilot in the Xreacher cloud: same agent, same memory, same chats as the web app.

<!-- Screenshot: the same chat in the Xreacher web app -->
![The same chat in the web app](assets/screenshot-web.png)

## Login

`xr login` opens `xreacher.com/pilot/device`. Sign in (or sign up free), click Copy code, paste it into the terminal, and Pilot starts. Inside xr, `/login` offers the Xreacher account first and other model providers under "Other". The key is stored in `~/.xreacher/auth.json`, readable only by you. `xr whoami` shows who is signed in; `xr logout` forgets the key here (revoke it everywhere on the API keys page, "Xreacher CLI").

Each `xr` start is a new chat, so two terminals never mix; memory is shared across chats. `xr continue` (`-c`) goes back into your latest chat, `xr resume` (`-r`) or `/resume` inside xr picks any older one (the main thread is where check-ins write). The footer shows when Pilot will come back on its own (`⏰ 2 set · next 13:26`); `/wakeups` lists what is set.

## Local bridge

Logged in, while `xr` is open, the cloud Pilot can use your computer:
- list, read, write and edit files in the folder where you started `xr`
- run shell commands there
- find a file you mention ("contact the seo csv") in that folder before asking for it, then in your workspace's files and lead lists
- send a file from that folder to your Xreacher workspace, whole (a CSV becomes a lead list without its rows passing through the chat). When Pilot needs a file and can't find it anywhere, the terminal shows the folder's CSVs and spreadsheets to choose from, or you type a path
- read real websites in your own AliasMode browser: pages as text and links, its own tab, your IP and your profiles (AliasMode's local API on 127.0.0.1:50400). Use it when `web_fetch` comes back empty, as placeholders, as a challenge or 403, or without the links you need. It never logs in, buys, posts or messages.

The fence, checked on your computer before anything runs:
- Paths must resolve (realpath, so symlinks count) inside the start folder.
- Secrets are never read or written: `.env*`, `*.pem`, `id_*`, `.ssh`, `.aws`, `.npmrc`, `.git-credentials`, keychains, `~/.xreacher`. Shell commands that name one (also through quotes, escapes or globs) are refused.
- Shell commands run without secret environment variables (names with KEY, TOKEN, SECRET, PASSWORD and the like).
- No prompts: commands run without asking. Want a question before the risky ones (`rm -r`, `sudo`, running a downloaded script, `git push`, uploads, `ssh`/`scp`/`nc`, `$`/backticks/`{a,b}`, paths outside the folder)? `xr config ask on` turns it on, `xr config ask off` turns it off again.

Honestly: this is a fence, not an OS sandbox. It reads the command's text, and a shell command can do anything you can. Start `xr` in a folder you are happy for Pilot to work in.

## Develop

```sh
npm install
npm test          # build, unit tests, end-to-end run against a fake cloud
npm run secrets   # gitleaks if installed, else a pattern check
```

`xr config host https://dev.example.com` (or `XREACHER_HOST=...` for one run) points the CLI at another Xreacher server. `sh scripts/awk-check.sh` draws the installer's animation under every awk it finds (they must match). See `CONTRIBUTING.md`; security reports: `SECURITY.md`.

## Star history

[![Star history](https://api.star-history.com/svg?repos=xreacherhq/pilot&type=Date)](https://star-history.com/#xreacherhq/pilot&Date)

## License

MIT. See `LICENSE`.
