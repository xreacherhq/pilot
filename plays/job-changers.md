---
name: job-changers
title: Buyers who just started a new job
description: Finds people in your ICP's roles who changed jobs in the last 90 days, while they review tools and set new budgets.
args:
channels: linkedin
needs: account
---
Needs a connected LinkedIn account with a Sales Navigator seat.
1. Read linkedin_sales_search_guide once. Then linkedin_sales_search on the account with Sales Navigator: the job titles, company size and places from the saved ICP, plus `changed_jobs`. Add `posted_recently` when the count is far bigger than needed.
2. Dedupe: when the list is done, mcp_dedupe_lead_lists against the earlier lists of this play.
3. Check fit: read 30 people with mcp_query_list_leads and write one line per person why they fit or not. Tighten the search if many don't.
4. Tag: scrape it with linkedin_start_scrape into the list `job-changers <date>`. The search link stays on the list as its source.
5. Write the opener from the move, short and with no pitch. Example: "Congrats on the new role at [company]. Most people in their first months there [the pain]: happy to share how others handled it."
6. Put the list on a LinkedIn campaign and launch it the way you normally do with the user.

## Run it daily
Sales Navigator keeps people in changed_jobs for 90 days, so run it weekly, not daily: the same search into a new dated list, then mcp_dedupe_lead_lists with the older ones. The campaign skips people it already reached.

## Why it works
- Spear reports 37.0% acceptance on LinkedIn requests sent because of a move to a new role, against 22.0% for company news (497,871 trigger-based requests, data through 2026-10-31): [getspear.ai](https://www.getspear.ai/blog-post/best-outbound-triggers-ranked).
- UserGems reports that UserTesting's outreach to past users who changed jobs got a 20% response rate, against 10% for its usual outreach: [usergems.com](https://www.usergems.com/blog/usertestings-pipeline-generation-strategy).
