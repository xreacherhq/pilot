---
name: hiring-signal
title: Companies hiring a role your product replaces or helps
description: Finds companies with an open job for a role right now, so the first line can name the hire and the gap it shows.
args: role
channels: email
needs: free
---
1. Run find_companies with source `jobs` and role "{{role}}" (add a location if the saved offer has a market). Try 2-3 wordings of the role (for example "SDR", "sales development representative", "BDR").
2. Dedupe: skip any company whose domain list_leads already has.
3. research_company each one. Keep it only if it fits the saved offer and ICP (size, market, what they sell). Write one line why it fits, or why not, and drop the misfits.
4. find_people for the person who owns the hire (the head of the team, or the founder at small companies). guess_email, then verify_email. Keep only valid addresses.
5. save_leads into the list `hiring-signal {{role}}`, with `source` = "hiring-signal: <job post URL>" and the fit line in `notes`.
6. Write each opener from the job post. Example: "Saw you're hiring an SDR. Before that hire starts, want to see how [offer] books the first meetings for you?"
7. queue_emails with a short sequence per person (read_skill copywriting and follow-ups first), then outbox_status. Launch it the way you normally launch a campaign with the user.

## Run it daily
Run the same find_companies search again. Job boards keep old posts up for weeks, so skip any domain already in the list and only take posts that are new since the last run. Report how many new companies you found, with two examples and their job posts.

## Why it works
- Spear reports a 19.8% reply rate and 26.7% acceptance on LinkedIn requests sent because of a hiring trigger (497,871 trigger-based requests, data through 2026-10-31; the denominator for replies is not stated): [getspear.ai](https://www.getspear.ai/blog-post/best-outbound-triggers-ranked).
- For scale: Instantly puts the average cold email reply rate at 3.43% (all replies / all emails sent, 2025 data): [instantly.ai](https://instantly.ai/cold-email-benchmark-report-2026).
