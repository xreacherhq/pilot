# Xreacher Pilot

An open-source agent for outbound, in your terminal. Think "Claude Code for lead gen": you say what you want ("find 500 SaaS founders who post about hiring and DM them on X"), and Pilot finds the leads, writes the copy, builds the campaign and runs it.

The CLI is `xreacher` (or `xr`). It is built on [Pi](https://github.com/earendil-works/pi), the MIT agent toolkit, and uses Pi's own terminal UI.

**Not affiliated with Anthropic.** "Claude Code" is only a comparison.

## Two modes

- **Logged out (local mode):** Pi runs on your computer with your own model key (Anthropic, OpenRouter or another Pi provider; GPT models are not supported). It has general tools: read, write and edit files in the folder you started it in, run shell commands there, and fetch web pages. Lead search, enrichment and sending answer "needs a free account: xr login".
- **Logged in:** the terminal is a window onto your Pilot in the Xreacher cloud. Same agent, same memory, same chats as the web app. Pilot can also reach the folder you started `xr` in (see "Local bridge").

## Open vs closed

Open (this repo, MIT):
- the CLI and its link to the cloud (`docs/protocol.md`)
- the agent loop setup on Pi
- the local bridge and its fence
- generic skills in `skills/`: platform limits, email sender rules, warm-up, copywriting, follow-ups, lead sourcing, reply handling, benchmarks with sources
- `sandboxd/`: the code sandbox server (one gVisor container per workspace, see its README)

Closed (stays in Xreacher):
- the lead data and data playbooks
- sending: accounts, proxies, the campaign engine
- Pilot's cloud tools, prompts and stats

## Install

Needs Node 22.19 or newer.

```sh
npm install -g @xreacher/pilot
xr
```

Logged out, pick a model in Pi with `/model`, and set your key the way Pi does (for example `ANTHROPIC_API_KEY` or `OPENROUTER_API_KEY` in the environment, or `/login` for a provider). Pi keeps its settings in `~/.xreacher/agent`.

## Login

```sh
xr login
```

It prints a code and opens `xreacher.com/pilot/device`. Sign in (or sign up free), check the code, approve. The terminal stores a key in `~/.xreacher/auth.json`, readable only by you. `xr whoami` shows who is signed in, `xr logout` forgets the key here; revoke it everywhere on the API keys page ("Xreacher CLI").

Then `xr` opens your main Pilot thread, the one your check-ins and chat apps use. `/threads` switches to another chat.

## Local bridge

Logged in, while `xr` is open, the cloud Pilot can use tools on your computer:

- list, read, write and edit files in the folder where you started `xr`
- run shell commands in that folder
- list and open your AliasMode browser profiles (the AliasMode app's local API on 127.0.0.1:50400)

The fence, checked here before anything runs:
- File paths must resolve (by realpath, so symlinks count) inside the start folder, read the way Pi reads them (`@path`, `~`, `file://`); the tool then opens exactly the checked path.
- Secrets are never read or written: `.env*`, `*.pem`, `id_*`, `.ssh`, `.aws`, `.npmrc`, `.git-credentials`, keychains, `~/.xreacher`. A shell command that names one, also through quotes, escapes or a glob such as `.en?`, is refused.
- Shell commands get an environment without secrets (names with KEY, TOKEN, SECRET, PASSWORD and the like are removed).
- No prompts for normal work. Risky commands ask you first: `rm -r`, `sudo`, running a downloaded script, `git push`, uploads (`curl -d/-F/-T`, POST), `ssh`/`scp`/`nc` and the like, `$`, backticks or `{a,b}` (which hide what a command touches), and paths outside the folder.
- A tool's result goes back to Xreacher, as the answer to Pilot's call. A shell command you allow can still reach other hosts.

Be honest with yourself about what this is: a fence, not an OS sandbox. It reads the command's text; a command that gets past it can do anything you can do. Start `xr` in a folder you are happy for Pilot to work in.

## Develop

```sh
npm install
npm test        # builds, then unit tests and an end-to-end run against a fake cloud
npm run secrets # gitleaks if installed, else a pattern check
```

`XREACHER_HOST=https://dev.example.com xr login` points the CLI at another Xreacher server.

## License

MIT. See `LICENSE`.
