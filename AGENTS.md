# Xreacher Pilot: set it up for the user

Use this when the user says "set it up", "set up Pilot" or "find leads for my site", or points you at github.com/xreacherhq/pilot. Go one step at a time and check each worked before the next. Talk in plain words. Don't dump commands on the user unless they ask.

1. **Node 22.19 or newer.** Run `node --version`. If it is missing or older, install the current LTS: nodejs.org, `brew install node` (macOS), `winget install OpenJS.NodeJS.LTS` (Windows), or the user's package manager.
2. **Install.** In a clone of this repo: `npm install && npm run build && npm link`. Without the repo: `npm install -g xreacher`. On Windows you can also run `irm https://raw.githubusercontent.com/xreacherhq/pilot/main/install.ps1 | iex`.
3. **Check.** Run `xr doctor` and fix what it reports before going on.
4. **Connect.** Run `xr connect`. It adds Pilot's tools and skills to Claude Code, Codex and Claude Desktop (whichever is installed), so Pilot runs on the user's own plan. Claude Desktop needs a restart. In Claude Code the tools load in the next session (`/mcp` lists them).
5. **Their site.** Ask for the user's website if you don't have it.
6. **First leads.** In a terminal: `xr try <site>`. In Claude Code (or any app with the tools loaded): `read_skill first-leads` and follow it. Show the leads, why each fits, the openers and where the CSV is. This sends nothing.
7. **Offer one play.** Run `xr play` to list the signal plays and suggest the one that fits their offer best (see docs/plays.md). Run it only if they say yes.

## If they want to send email

- Call `setup_status` first.
- **Offer:** read their site (`web_fetch`), ask 2-3 questions (who buys, the pain, proof, the call to action, sender name), then `save_offer`.
- **Mailbox:** `add_mailbox`. Gmail and Google Workspace need an app password (myaccount.google.com/apppasswords). Microsoft 365 / Outlook: `connect_microsoft` with their own Azure app. Recommend a separate, warmed-up sending domain (`read_skill warmup-and-volume`).
- **Optional keys** (`set_key`): `serper_api_key` (2,500 free searches, no card) if searches get blocked (search and web_fetch already use anyfetch, no key needed); `reoon_api_key` (600 free checks a month) or a free Xreacher account (`xr login`: 500 email checks + 500 database leads a month); `booking_link` + `booking_api_key` (iClosed, Cal.com, Calendly) or `calendar_ics_url`; `default_timezone`.
- **First small campaign:** `find_companies` → `research_company` → `find_people` → `guess_email` + `verify_email` → `save_leads` → `queue_emails` for 10-20 people, then `outbox_status`. Get the user's yes on the copy before `queue_emails`.
- Sending runs while their AI app (or `xr`) is open. `xr worker` in a terminal keeps it going.

DMs on X, LinkedIn and Telegram need a paid Xreacher plan.

Working on this repo's code instead? See README.md and CONTRIBUTING.md.
