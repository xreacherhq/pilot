---
name: competitor-followers
title: People who follow a competitor
description: Finds active followers of a competitor's X account who fit your ICP: they already care about the category.
args: rival
channels: x
needs: account
---
1. Database first: mcp_search_lead_database with filters {follows: ["{{rival}}"]} plus bio words from the saved ICP. Each person comes with why they matched ("follows {{rival}}; bio: ..."). Save the best with save_lead_database_list: strongest evidence first, and the evidence is kept as their fit reason for the opener. Only when the database has nobody following {{rival}} yet (or too few), go live: start_scrape with scrapedFrom `followers` and sourceProfiles [{{rival}}]. Fill `target` from the saved ICP in one sentence, and `bioExclude` with words for people you don't sell to (for example agency, freelancer, hiring). Keep the activity filter on.
2. Dedupe: when the list is done, mcp_dedupe_lead_lists against the other lists of this play and your main cold lists.
3. Check fit: read 30 bios with mcp_query_list_leads and write one line per person why they fit or not. If many don't fit, mcp_filter_list_leads and mcp_remove_filtered_list_leads with the words that mark them.
4. Tag: name the list `competitor-followers @{{rival}}`. The scrape keeps the source account on the list.
5. Write an opener that fits anyone who follows {{rival}}. Example: "Guessing you follow {{rival}} for [topic]. We do [the different thing]: worth 2 minutes?"
6. Put the list on an X campaign and launch it the way you normally do with the user. X DMs need the paid plan.

## Run it daily
Followers change slowly. Once a week, rescrape_lead_list (or a new dated list) and dedupe against the old one; the campaign skips people it already messaged.

## Why it works
Following a competitor is a public choice to hear about the category, so the person knows the problem without being told.
