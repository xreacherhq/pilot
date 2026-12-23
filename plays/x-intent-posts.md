---
name: x-intent-posts
title: X posts asking for what you sell
description: Finds people on X who posted this week asking for a recommendation, or complaining about the job your offer does.
args: need
channels: x
needs: account
---
1. mcp_search_x_posts with 3-4 wordings: "anyone recommend {{need}}", "looking for {{need}}", "best {{need}}", "{{need}} alternative".
2. Dedupe: skip authors already in the list.
3. Read each post and bio. Keep only people asking for themselves or their company who fit the saved offer and ICP; write one line why. Drop vendors replying with their own tool, and bots.
4. Tag: mcp_create_lead_list on X named `x-intent-posts {{need}}` with the kept @handles (or mcp_add_leads_to_list). Keep each post's link in your report.
5. Write each opener from their post. Example: "Saw you asking for a {{need}} that [their requirement]. That's what [offer] does: want the link?"
6. Put the list on an X campaign and launch it the way you normally do with the user. X DMs need the paid plan.

## Run it daily
schedule_create (once a day; paid plan) with the same searches. Take only posts since the last run. A day with nothing is normal. Re-adding a person changes nothing.

## Why it works
A person who just asked for a recommendation is choosing now, and the message answers their own question.
