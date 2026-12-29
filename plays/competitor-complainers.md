---
name: competitor-complainers
title: People unhappy with a competitor
description: Finds posts and reviews where people complain about a competitor or ask for an alternative, and offers them a way out.
args: rival
channels: email
needs: free
---
1. Signed in with xreacher_search_x_posts listed: search live X posts for the same phrases (for example `"{{rival}} alternative" -filter:replies lang:en`, sort latest). Cost: 1 search from the account's daily X search cap per call. Otherwise, and for the other sites, run find_mentions with "{{rival}} alternative", "switching from {{rival}}", "{{rival}} cancelled", "{{rival}} support" (days 30). Also web_search for public reviews of {{rival}} that name the reviewer and their company. Read review pages with web_fetch, or the browser when web_fetch gets nothing.
2. Dedupe: skip post URLs and people already in the list.
3. Keep only real users of {{rival}} who fit the saved offer and ICP, and whose complaint is something the offer solves. Write one line why. Drop {{rival}}'s staff, other vendors and affiliates.
4. Find who they are from their profile, site or the company they name. find_people, guess_email, verify_email. Skip anyone you can't identify for sure.
5. save_leads into the list `competitor-complainers {{rival}}`, with `source` = "competitor-complainers: <post or review URL>" and the fit line in `notes`.
6. Write each opener from their complaint, without attacking {{rival}}. Example: "Saw your post about [the problem] with {{rival}}. We built [offer] around fixing exactly that: want a look?"
7. queue_emails, then outbox_status. Launch it the way you normally launch a campaign with the user.

## Run it daily
Run find_mentions with days 2 and the same phrases, skip post URLs already in the list, and add new reviews when the review pages show newer ones.

## Why it works
A complaint about a tool they already pay for shows budget, a need and a reason to switch, all at once.
