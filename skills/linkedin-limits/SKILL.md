---
name: linkedin-limits
description: LinkedIn connection request, message, note and InMail limits, and Xreacher's per-account limits and warm-up for LinkedIn. Load before planning LinkedIn volume, setting LinkedIn limits, or when a LinkedIn account sends less than expected.
---

# LinkedIn limits

## What LinkedIn says
LinkedIn Help "Invitation limit" (linkedin.com/help/linkedin/answer/a551012, checked 2026-11-29):
- It publishes **no daily or weekly number** for connection requests. Sending many invitations in a short time can restrict the account.
- The network maximum is 30,000 first-degree connections.
- Most restrictions are removed by themselves within one week.
- After you withdraw an invitation you cannot invite the same person again for up to three weeks.
- With too many outstanding invitations, wait up to one month before sending another.

About 100 requests a week is what outreach tools commonly observe. It is not a LinkedIn number.

## How Xreacher handles it
- **Limits are per account, not per campaign** (since 2026-11-29). A LinkedIn campaign has no daily or weekly limit of its own. On Accounts > Daily limits each account has:
  - Connection requests a day: Auto = 15 to 20, or a number up to 100 (above 40 changes nothing in flows).
  - Connection requests a week: default 100, up to 200.
  - Likes, follows, profile visits, InMails, free InMails and Sales Navigator scraping.
  The same numbers apply in every campaign of the account, counted together.
- **Messages**: 40 a day per account (not adjustable).
- **Connection notes**: at most 300 characters. A free LinkedIn account gets about 5 notes a month. When LinkedIn refuses the note, Xreacher sends the invite without it.
- **Stale invites** are withdrawn by themselves, which keeps the pending pile under LinkedIn's ceiling.
- **Warm-up** of newly connected accounts (since 2026-11-29), from the account's connections when it first sends:
  - 500+ connections: 10 requests on day 1, then +3 a day (full speed in about a week).
  - 100-499: 7, then +2 a day.
  - under 100 (a new profile): 5, then +1 a day (about 2 to 4 weeks).
  Messages, visits, follows and InMails follow the same share of a warmed account's 20 requests. Skip it for an account already used to this volume: the account's menu > "Skip warm-up (already warm)", or the LinkedIn warm-up tool. Accounts connected before 2026-11-29 15:00 UTC do not warm up.

## When a LinkedIn account sends less than expected
1. Warm-up: the Accounts page says today's number and when it reaches full speed.
2. The account's daily or weekly request limit is used up across its campaigns.
3. Few people accept: requests go out but the flow's next steps wait on "If they accept".
4. Out of notes on a free account: invites still go, without the note.
