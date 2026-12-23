---
name: influencer-post-engagers
title: People who engage with an industry voice's posts
description: Finds people who reply to, quote or repost the posts of someone your buyers follow, and reaches them while the topic is fresh.
args: voice
channels: x
needs: account
---
1. mcp_get_x_recent_posts for @{{voice}}. Pick posts from the last 7 days on a topic close to the saved offer. If you don't know who the voices are, mcp_suggest_x_seed_accounts for the ICP's market first.
2. mcp_get_x_post_engagers for each picked post (replies and quotes first). For a post with more than 200 engagers, use start_scrape with scrapedFrom `tweet`.
3. Dedupe: drop people already in the list.
4. Read each bio. Keep only people who fit the saved offer and ICP; write one line why. Drop other vendors, fan accounts and bots.
5. Tag: mcp_create_lead_list on X named `influencer-post-engagers @{{voice}}` with the kept @handles (or mcp_add_leads_to_list). Keep each person's post link in your report.
6. Write the opener from the topic, not from "I saw you like X's post". Example: "You were in the thread on [topic] this week. Curious: how do you handle [the pain] today?"
7. Put the list on an X campaign and launch it the way you normally do with the user. X DMs need the paid plan.

## Run it daily
schedule_create (once a day; paid plan) with this recipe, taking only posts newer than the last run. Re-adding a person changes nothing; the campaign skips people already messaged.

## Why it works
- Needle reports a 45.8% reply rate (27 of 59) for people who engaged with an influencer's LinkedIn posts, the highest of its lists, against 9.9% for its own page followers (2026-12-13; small sample): [needle.app](https://needle.app/gtm-playbook/play-1-influencer-engagers).
