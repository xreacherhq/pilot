---
name: competitor-engagers
title: People who engage with a competitor's posts
description: Finds people who liked, replied to or reposted a competitor's recent X posts: they are active in the topic this week.
args: rival
channels: x
needs: account
---
1. mcp_get_x_recent_posts for @{{rival}}. Pick the posts from the last 7 days that are about the problem the saved offer solves (skip memes, hiring posts and giveaways).
2. mcp_get_x_post_engagers for each picked post (replies and quotes first, then reposts, then likes). For a post with more than 200 engagers, use start_scrape with scrapedFrom `tweet` instead.
3. Dedupe: drop people already in the list, and {{rival}}'s own staff.
4. Read each bio. Keep only people who fit the saved offer and ICP; write one line why. Drop other vendors, agencies selling the same thing, and bots.
5. Tag: mcp_create_lead_list on X named `competitor-engagers @{{rival}}` with the kept @handles (or mcp_add_leads_to_list when it exists). Keep each person's post link in your report.
6. Write the opener from what they engaged with, and leave {{rival}} out of the message. Example: "Saw you in the replies on that post about [topic]. We take a different approach to it: [one line]. Worth a look?"
7. Put the list on an X campaign (mcp_set_campaign_lists for a live one), and launch it the way you normally do with the user. X DMs need the paid plan.

## Run it daily
Set a schedule (schedule_create, once a day; paid plan) with this whole recipe. Each run takes only posts newer than the last run. Adding a person who is already in the list changes nothing, and the campaign skips people it already messaged.

## Why it works
- Needle reports a 45.8% reply rate (27 of 59) for people who engaged with an industry voice's LinkedIn posts, against 9.9% for its own page followers (2026-12-13; a small sample, Needle calls it a direction): [needle.app](https://needle.app/gtm-playbook/play-1-influencer-engagers). A competitor's post is the same kind of signal: a public action on the topic, this week.
