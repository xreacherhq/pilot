---
name: telegram-groups
title: Members of a niche's Telegram groups
description: Finds the active members of Telegram groups about a niche, where your buyers talk to each other.
args: niche
channels: telegram
needs: account
---
1. telegram_find_groups with "{{niche}}" and who the saved ICP is, then telegram_check_group_search. Pick the groups whose members are buyers (not traders, job seekers or spam), and say in one line which you took and why.
2. Scrape each with telegram_scrape_found_group (or telegram_start_scrape for a t.me link the user gives), with activityFilter for members seen recently. The Telegram lead database (mcp_search_telegram_lead_database by groups, with nameWords like founder or ceo) is a faster second source.
3. Dedupe: mcp_dedupe_lead_lists across the group lists.
4. Check fit on bios: mcp_query_list_leads with bioHasAny / bioHasNone. Write one line per person for a sample of 30, and move the good matches into their own list with mcp_add_leads_to_list.
5. Tag: name each list `telegram-groups {{niche}} <group>`. The group stays on the list as its source.
6. Write the opener from the shared group. Example: "Saw you in [group]. Quick one: how are you handling [the pain] right now?"
7. Put the list on a Telegram campaign and launch it the way you normally do with the user.

## Run it daily
Groups gain new members every day. Once a week, scrape the same groups into a new dated list and dedupe against the older ones; the campaign skips people already messaged.

## Why it works
People join a niche group to talk about that niche, so the group itself says what they care about.
