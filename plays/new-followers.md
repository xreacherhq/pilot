---
name: new-followers
title: Your new followers and post engagers
description: Messages people who just followed you or engaged with your posts on X: they already know who you are.
args:
channels: x
needs: account
---
1. On the X campaign, use_my_audience with sources `followers` (timing `new`) and `engagers`. Keep activeWithinDays on. There is nothing to scrape: each sending account works its own audience at send time.
2. Dedupe: the campaign never messages the same person twice, and people other campaigns reached are skipped.
3. Fit: this audience can't be checked one by one before sending. Write the copy so it works for anyone who follows you, and look at who replies in the first days. If many are off-target, say so to the user.
4. Tag: the campaign's source shows as your followers and engagers. Name the campaign `new-followers`.
5. Write the opener from the follow, with no pitch in the first line. Example: "Thanks for the follow. What got you interested in [your topic]?"
6. Launch it the way you normally do with the user. X DMs need the paid plan.

## Run it daily
Nothing to re-run: new followers and new engagers are picked up as they come. Check the replies once a day (mcp_list_replies) and answer the warm ones fast.

## Why it works
- Needle reports a 9.9% reply rate for people who follow its LinkedIn page (2026-12-13, small sample): [needle.app](https://needle.app/gtm-playbook/play-1-influencer-engagers). For scale, Instantly's average for cold email is 3.43% (2025 data; another channel, so only a rough comparison): [instantly.ai](https://instantly.ai/cold-email-benchmark-report-2026).
