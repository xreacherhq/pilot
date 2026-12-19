# Xreacher Pilot: setting it up for a user

If the user asks you to "set up Pilot", "set up Xreacher Pilot" or "get me started", do this, one step at a time, checking each worked before the next. Explain in plain words; don't dump commands on them unless they ask.

1. **Node 22.19 or newer**: `node --version`. If it's missing or older, install the current LTS (nodejs.org, or `brew install node` on macOS, or the user's package manager).
2. **Install Pilot**: from this folder, `npm install && npm run build && npm link` (gives the `xr` command). Without the repo: `npm install -g xreacher`.
3. **Connect it to their AI app**: `xr connect`. It adds Pilot's tools to Claude Code, Codex and Claude Desktop (whichever is installed), so Pilot runs on their own Claude or ChatGPT plan. Claude Desktop needs a restart afterwards. In Claude Code, the tools appear in the next session (`/mcp` lists them).
4. In a new session with the tools loaded, call **setup_status**, then:
   - **Their offer**: ask for their website, read it (web_fetch), ask 2-3 questions (who buys, the pain, proof, the call to action, sender name), then save_offer.
   - **A mailbox to send from**: add_mailbox (Gmail / Google Workspace need an app password: myaccount.google.com/apppasswords) or connect_microsoft (Microsoft 365 / Outlook, with their own Azure app). Recommend a separate sending domain that is warmed up (read_skill warmup-and-volume).
   - **Optional keys** (set_key): a search key (brave_api_key or serper_api_key) if searches get rate-limited; an email checker (reoon_api_key, 600 free checks a month) or a free Xreacher account (`xr login`: 500 email checks + 500 database leads a month); booking (booking_link + booking_api_key for iClosed, Cal.com or Calendly, or calendar_ics_url); default_timezone.
5. **A first small campaign together**: find_companies → research_company → find_people → guess_email + verify_email → save_leads → queue_emails for 10-20 people, then outbox_status.
6. Tell them sending runs while their AI app (or `xr`) is open, and `xr worker` in a terminal keeps it going.

Working on this repo's code instead? See README.md and CONTRIBUTING.md.
