---
name: x-limits
description: X (Twitter) DM limits and how Xreacher keeps X accounts inside them (Premium tiers, X Auto, per-account caps, follows and likes). Load before planning X volume, setting X limits, or when an X account sends less than expected.
---

# X limits

## What X says
- **Message requests** (a DM to someone you have no conversation with) per 24 hours, by plan: Free 7, Premium 35, Premium+ 75, Premium Business 500. Source: X Help "About Chat" (help.x.com/en/using-x/about-chat), as quoted by several third-party guides in Nov 2026. (not verified at the source: help.x.com refused our fetch on 2026-11-29.) Xreacher's own knowledge base uses the same 7 / 35 / 75.
- **All DMs**: 500 a day per account. Source: X Help "Understanding X limits" and "Direct Message FAQs". (not verified at the source, same reason.) The same FAQ says sending the same message or link to many accounts can be reported as spam and block DMs for a while.
- X can lower limits for a while without notice.

## What it means
- Cold volume is set by Premium: a non-Premium account reaches about 7 new people a day (about 210 a month). Premium is 5x that.
- Replies inside an existing conversation and DMs to people who follow the account are not message requests.

## How Xreacher handles it
- **X Auto daily limit** (default): starts low (non-Premium 5 a day, Premium 20 a day), grows step by step while sends succeed, and backs off when X pushes back. One rolling 24-hour budget per account, so campaigns that share an account can never go over it together.
- **Warm-up** (account setting, X only): the daily DM goal grows with the DMs the account has sent so far: under 5 sent = 5 a day, 5-14 = 10, 15-29 = 15, 30-54 = 25, 55-94 = 40, 95-179 = 85, 180-314 = 135, 315-514 = 200, 515-814 = 300, 815+ = 450 (done). Enable or disable it from the account's menu on the Accounts page.
- **Per-account daily cap** (Accounts page, up to 500): first messages per day across all campaigns of the account. The lower of the cap and the campaign limit wins. Follow-ups, likes and follows are not counted in it.
- **Follow and like before the DM** have their own daily limits per account, apart from the DM limit. Auto-unfollow (default 7 days after the follow) keeps the following count healthy.
- A fixed daily limit on a campaign is only for users who ask for one. Auto is right for almost everyone.

## When an X account sends less than expected
1. No Premium: 7 cold DMs a day is X's limit, not a bug.
2. X Auto or warm-up is still ramping: say today's number and that it grows while sends succeed.
3. A per-account cap, or other campaigns on the same account, use up the day.
4. The account is logged out, locked or suspended (check its health). A suspended account never comes back by reconnecting: replace it.
