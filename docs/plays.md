# Signal plays

A play is a recipe for one buying signal: something a person or company did recently that makes a message relevant today (they posted asking for a tool, opened a job, raised money, started a new role). Pilot finds the people with that signal, checks each one fits your offer, writes the first line from the signal, and puts them in a campaign or list.

The recipes live in [`plays/`](../plays), one Markdown file each.

## Run a play

```sh
xr play competitor-engagers rival_handle
xr play hiring-signal SDR
xr play local-businesses dentist "Austin, Texas"
```

The words after the play's name fill its `args`, in order. Quote an argument that has spaces.

Before the first play, save your offer (in Pilot: "set up my offer", or `save_offer`): every play checks fit against it.

- `needs: free` plays work logged out, on your own model, with the free toolkit (email from your own mailbox).
- `needs: account` plays read data only the Xreacher cloud has (X, LinkedIn and Telegram audiences). Sign in with `xr login`. Sending DMs and daily schedules need the paid plan.

In Claude Code, Codex or Claude Desktop (after `xr connect`), ask: "run the hiring-signal play for SDR".

## File format

```
---
name: hiring-signal
title: Companies hiring a role your product replaces or helps
description: One line: what it finds and why it works.
args: role
channels: email
needs: free
---
1. Numbered steps for Pilot, second person, using {{role}} placeholders.

## Run it daily
What to re-check each day and how to skip leads already seen.

## Why it works
1-3 numbers with a link to the source, or one sentence on why the signal makes sense.
```

Fields:
- `name`: the file name without `.md`, kebab-case.
- `title`: plain words, shown on the play's page.
- `description`: one line, no placeholders.
- `args`: argument names in order, space-separated. May be empty.
- `channels`: any of `x linkedin telegram email`.
- `needs`: `free` (works logged out on the user's own model) or `account` (needs an Xreacher login, free or paid).

The steps always cover, in this order: find the signal, dedupe, check fit against the saved offer and ICP with a one-line reason per lead, tag each lead with the signal and its source URL, write the opener from the signal (one example), and add the leads to a campaign or list. The launch stays Pilot's normal launch step.

## Contribute a play

Open a pull request that adds one file to `plays/`. Checklist:

- [ ] The file name equals `name`, kebab-case, and doesn't repeat an existing play.
- [ ] The frontmatter has all six fields, in the format above.
- [ ] Every step uses a tool Pilot really has (`src/free/tools.ts` for free plays; for account plays, a tool the signed-in Pilot lists). If a step needs cloud data, `needs` is `account`.
- [ ] It dedupes, checks fit with a one-line reason per lead, and tags each lead with the signal and source URL.
- [ ] One example opener that uses the signal, short, no hype.
- [ ] A "Run it daily" section that skips leads already seen.
- [ ] "Why it works" numbers each link their source and say what they are a share of. No invented numbers; if there is no source, one sentence on why the signal makes sense.
- [ ] No customer names, private hosts, or numbers about Xreacher's own users or volume.
- [ ] Plain, short English. You ran it once and it found real leads.

## Page template

Each play can become a page. A page shows:

- **Title**: the play's `title`.
- **Who it finds**: the `description`, plus the channels and whether it is free or needs an account.
- **The steps in plain words**: 4-6 short lines from the play's steps, without tool names.
- **The numbers**: the "Why it works" section as written, with its source links. Nothing added.
- **The command**: `xr play <name> <args>`, with a sample value for each arg.
- **A copy-paste prompt** for Claude Code or Codex users with Pilot's tools (`xr mcp`, added by `xr connect`), for example: "Use the xreacher tools to run the hiring-signal play for the role SDR: find the companies, check each fits my saved offer, and show me the leads and openers before anything is sent."
