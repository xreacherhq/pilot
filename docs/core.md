# The agent core

`src/core/` is the part of Pilot's agent that the Xreacher cloud runs. The cloud
is closed, but it does not carry a copy of this code: it installs this package
at a pinned commit and imports `xreacher/core`. What is Pilot's own (its tools,
its prompt, its rules, its storage) is passed in through the options below.

Status, 2026-12-07: our test environment runs on this import. xreacher.com
switches with its next release; until then it runs the same code from a copy
inside the closed app.

The engine itself is [Pi](https://github.com/earendil-works/pi). Pi runs the
model and the tools. The core is everything around one turn of it on a server.

```ts
import { createSession, driveTurn, toPiTool, toolGate } from "xreacher/core";
```

## What is in it

| File | What it does |
|---|---|
| `session.ts` | Pi set up for a server. `createSession` builds a session from stored entries for one turn: nothing on disk, no file or shell tools of its own, only the tools passed in. `toPiTool` turns a plain JSON-Schema tool into a Pi tool. `load_tools` declares rarely used tools only once the model asks for them, which keeps the fixed prompt small. `onNewEntries` hands each new transcript entry to the host to store. |
| `session.ts`, own models | `ownRuntime` and `signIn` run a user's own model key or subscription. Every request they cause goes out through the `fetch` they are given (a proxy); there is no way to build one without it. |
| `turn.ts` | `driveTurn` runs one turn: how it starts, the step cap, a stop or a coming restart between two steps, the next model of the chain when one fails or only thinks. `unfinishedResults` gives a result to tool calls a stopped process left open, so the chat can go on. `wordsOnly` asks for a last answer without tools. |
| `gate.ts` | `toolGate` shows every tool call to the host before it runs. The host lets it run or blocks it with what the model reads instead; a blocked call can end the run (a question, a yes to wait for). |
| `repeat.ts` | The repeat guard: the same call a third time in one turn is refused, with the reason the earlier ones failed when they did. |
| `protocol.ts` | The wire between the CLI and the cloud (`docs/protocol.md`). |

## What a host brings

- the tools (`toPiTool`) and the system prompt (a Pi extension on `before_agent_start`)
- the models to try, best first, and what each call cost (`usageOf`)
- when a turn must stop: a budget, the user's Stop, a deploy (`stop`, `restarting`, `between`)
- the rules behind the gate: what needs a yes, what a user switched off
- where entries are stored and how a session is locked

Nothing in `src/core/` imports from the rest of this repo except `protocol.ts`
being used by the CLI, so it can be used on its own.

## Node

Pi is ESM-only and needs Node 22.19 or newer. `session.ts` loads it on first
use with a plain `import()`, so a host that is CommonJS, or that bundles its
web server for an older Node, can still import the core; only the process that
runs turns needs the newer Node.
