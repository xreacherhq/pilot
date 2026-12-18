# CLI to cloud protocol (v1)

Logged in, `xr` is a window onto the user's Pilot in the Xreacher cloud: the same agent, memory and chats as the web app. This is the wire between the two. Plain HTTPS, JSON in, NDJSON out. The app forwards each turn to the Pilot worker that runs it.

Every request carries `Authorization: Bearer <token>`, the token from `xr login` (stored in `~/.xreacher/auth.json`, mode 0600). A `401` means the token is missing, revoked or expired: run `xr login` again.

## Login (pasted code)

1. The CLI opens `<host>/pilot/device`. The user, signed in (or after signing up free), gets a one-time code there, like `BCDF-GHJK-LMNP-QRST`, with a Copy button. It works once, for 10 minutes; the server keeps only its hash.
2. The user pastes it into the terminal. The CLI sends `POST /api/pilot/device/token` with `{ code }` (no auth, limited per IP):
   - `{ token, email }`: signed in (the code is then used up).
   - `400 { error: "invalid_code" }`: wrong, used or too old. The CLI asks again.
   - `429`: too many tries; wait a minute.

The code only ever shows to the account it signs in, so a link can't approve someone else's terminal. `echo CODE | xr login` works too.

The token is an Xreacher API key (`xrk_live_...`). It shows on the API keys page as "Xreacher CLI" and can be revoked there.

## A turn

`POST /api/pilot/cli/turn` with one of `message`, `answers` or `approval`:

```json
{
  "conversationId": "optional: the chat; omitted = the workspace's main thread",
  "newThread": "optional, with no conversationId: start a new chat instead (each xr start does)",
  "message": "how are my campaigns?",
  "answers": { "<question id>": "<value>" },
  "approval": { "id": "<approvalId>", "decision": "approved" },
  "bridge": { "cwd": "/Users/me/leads", "os": "darwin", "tools": ["ls", "read", "write", "edit", "bash", "aliasmode", "local_browser"] }
}
```

The main thread is the one Pilot's check-ins and chat apps (Telegram, Slack) write to. The web app shows every chat, so a turn from the terminal is in the panel too.

The answer is `application/x-ndjson`, one event per line:

| Event | Meaning |
|---|---|
| `{"type":"ping"}` | keep-alive, every 15 s |
| `{"type":"text","delta":"..."}` | Pilot's words, streamed |
| `{"type":"tool","id","title","status","result?"}` | a cloud step: `running`, then `success` / `error` / `held` |
| `{"type":"bridge","id","tool","args"}` | Pilot asks this CLI to run a local tool (below) |
| `{"type":"ask","id","question","options":[{"label","value"}],"allowCustom"}` | a question; answer with `answers: { id: value }` in the next turn, or just type |
| `{"type":"confirm","approvalId","title","body","confirmLabel","danger?"}` | a change waiting for a yes; answer with `approval` in the next turn |
| `{"type":"notice","text"}` | a step that needs the web app (a login form, a payment), or a line on why the turn pauses |
| `{"type":"thread","conversationId"}` | the turn's chat, as soon as the cloud knows it (so a turn that dies can be carried on in it) |
| `{"type":"resume","afterMs"}` | the turn ended with work left for a reason that is not the user's (Pilot restarted, one request's time ran out): send a turn with no `message` in the same chat after `afterMs`. The CLI does this by itself, and also when the stream drops or ends without `done`; nobody has to type "go on" |
| `{"type":"error","message"}` | something failed; the stream still ends with `done` |
| `{"type":"done","conversationId?"}` | the turn is over; keep `conversationId` for the next turn |

Closing the stream (Esc, Ctrl+C) stops the turn in the cloud before its next step.

## Local tools (the bridge)

Only a turn that sends `bridge` gets local tools, and only for that turn. Pilot sees them as `local_ls`, `local_read`, `local_write`, `local_edit`, `local_bash`, `local_aliasmode`, `local_browser` and `local_upload`. When it calls one, the stream sends

```json
{"type":"bridge","id":"8f1c...","tool":"read","args":{"path":"leads.csv"}}
```

and waits (up to 4 minutes) for the CLI to run it and post the result:

`POST /api/pilot/cli/bridge` with `{ "id": "8f1c...", "text": "<the tool's output>", "isError": false }`, answered `{ "ok": true }` (`404` when nothing waits on that id any more).

The stream then carries on. Arguments follow Pi's own tools (pi-coding-agent 1.6.0):

| tool | args |
|---|---|
| `ls` | `{ path?, limit? }` |
| `read` | `{ path, offset?, limit? }` (lines) |
| `write` | `{ path, content }` |
| `edit` | `{ path, edits: [{ oldText, newText }] }` |
| `bash` | `{ command, timeout? }` (seconds) |
| `aliasmode` | `{ op: "list_profiles", search? }` or `{ op: "open_profile", profileId }` |
| `local_browser` | `{ op: "open", url }`, `{ op: "read", offset? }`, `{ op: "extract", selector, fields?, next?, pages? }`, `{ op: "click", target }`, `{ op: "type", target, text, enter? }`, `{ op: "scroll", times? }`, `{ op: "close" }`, `{ op: "profiles" }`, `{ op: "new_profile", profile? }` |
| `upload` | `{ path }`: that file goes to the workspace's files (`POST /api/agent/files`, multipart field `file`, the login as `Authorization: Bearer`; up to 25 MB) and the result is its `[file <name> · id <id> · <size>]` line. `{ reason? }` without a path: the user chooses a file in the terminal (the folder's CSVs and spreadsheets, or a typed path), which is then sent the same way |

The CLI decides what runs: see "Local bridge" in the README. A refused call comes back with `isError: true` and the reason as text.

## Messages while a turn runs

`POST /api/pilot/cli/steer` with `{ "conversationId": "...", "id": "<your id>", "text": "..." }`, answered `{ "queued": true }` when a turn is running on that chat. The turn reads it after its current step and sends `{ "type": "steered", "id": "...", "text": "..." }` in its stream. `queued: false` (or `404` from an older server): no turn runs there, send it as a turn. A message the turn ends without reading is dropped by the cloud: send it as the next turn.

## Chats

`GET /api/pilot/cli/threads` answers `{ main, threads: [{ id, title, updatedAt }] }`: the 20 latest chats and the main thread's id. `/threads` in the CLI uses it.

## Wake-ups

`GET /api/pilot/cli/wakeups` answers what brings Pilot back to the workspace without the user writing: the 6-hour check-in, schedules, watched lists, whole-list reads and background jobs.

```json
{
  "items": [{ "kind": "loop", "title": "Screen web3 lists", "next": "2026-12-01T13:26:00.000Z", "detail": "Repeats: every 45m" }],
  "next": "2026-12-01T13:26:00.000Z",
  "count": 1,
  "off": null
}
```

`next` is when one runs next (null while it waits on a list or a step); the top-level `next` is the soonest, never a check-in that is already due. `off` says why the check-in and schedules don't run now: `"paused"` (Pilot paused), `"off"` (Pilot doesn't run on its own here), `"pro"` (the free plan) or `"over_cap"` (the week's allowance used); then no `next` is given. The CLI's footer shows `⏰ <count> set · next <local time>` (or `⏰ paused`, `⏰ off · …`) and refreshes at start, after each turn and every minute while idle; `/wakeups` prints the list. A `404` (an older server) shows nothing; a `401` (a revoked or expired key) clears it and stops asking.

## Limits

Turns share the web panel's limit (15 a minute, 150 an hour per user) and the user's weekly Pilot allowance.
