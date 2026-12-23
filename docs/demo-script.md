# Demo recording plan: the free path in Claude Code

Goal: a 20-30 second clip that shows a real result with no signup. It replaces `assets/demo.gif`.

## Before you record

- A clean machine user with Claude Code signed in on a Claude plan. No Xreacher login.
- Pilot installed and connected: `npx xreacher connect`, then a new Claude Code session.
- Run the whole flow once off camera, so the search cache is warm and nothing surprises you.
- Terminal about 110 x 32, large font, dark theme. Hide the clock, the username and any other tabs.
- Use a real public site for the demo (acme.com in this plan). Blur lead names and emails in the edit, or use a site whose leads are fine to show.
- Record at 2x real speed or cut the waiting. Say "sped up" in the caption.

## Shots

| # | Time | Screen | Note |
|---|---|---|---|
| 1 | 0-3 s | A terminal. Type `npx xreacher connect`. It prints that Pilot was added to Claude Code. | Cut the npm download. |
| 2 | 3-6 s | Start `claude`. Type: `try acme.com` | Keep the typing real, not pasted. |
| 3 | 6-12 s | Claude Code calls Pilot's tools: reading the site, finding companies, finding people. | Speed up. Leave the tool names readable for a moment. |
| 4 | 12-22 s | The answer: a table of 25 leads. Columns: name, title, company, why they fit, first message. | Hold 3 s. Slow scroll so two or three reasons and drafts can be read. |
| 5 | 22-27 s | The last line gives the CSV path. Open it (`open leads.csv` or a quick `head`). | Show the same rows in the CSV. |
| 6 | 27-30 s | End card: `npx xreacher connect` and github.com/xreacherhq/pilot | Plain text, no music needed. |

## Rules

- Everything on screen is a real run. No mocked output, no edited numbers.
- Show that nothing was sent. If the answer says "nothing sent", keep that line in frame.
- No Xreacher user or volume numbers on screen.
- Export a GIF (under 8 MB, for the README) and an MP4 (for X and the website).
- Caption for the README: "Real run in Claude Code, sped up: 25 leads for one site, no signup."
